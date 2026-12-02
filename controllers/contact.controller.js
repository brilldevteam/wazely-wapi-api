import { Contact, CustomField, User, Tag, ImportJob, Role, Workspace } from '../models/index.js';
import mongoose from 'mongoose';
import * as segmentService from '../services/segment.service.js';
import * as funnelService from '../services/funnel.service.js';
import { removeChatFromQueue } from '../utils/agent-assignment.service.js';

import { getContactExportQueue } from '../queues/contact-export-queue.js';
import { getContactImportQueue } from '../queues/contact-import-queue.js';
import path from 'path';
import fs from 'fs';
import { getCustomerPrivacy, sanitizeContactRecord, sanitizeContactRecords } from '../utils/customer-privacy.js';

const validateTags = async (tagIds, userId) => {
  if (!tagIds || tagIds.length === 0) {
    return { isValid: true, errors: [] };
  }

  const errors = [];

  const validTagIds = tagIds.filter(id => mongoose.Types.ObjectId.isValid(id));

  if (validTagIds.length !== tagIds.length) {
    errors.push('Some tag IDs are not valid');
    return {
      isValid: false,
      errors
    };
  }

  const validTags = await Tag.forUser(userId).select('_id').lean();
  const validTagObjectIds = validTags.map(tag => tag._id.toString());

  for (const tagId of validTagIds) {
    if (!validTagObjectIds.includes(tagId.toString())) {
      errors.push(`Tag with ID '${tagId}' does not exist or does not belong to you. Please create it first using the tags API.`);
    }
  }

  return {
    isValid: errors.length === 0,
    errors
  };
};

const validatePhoneNumber = (phoneNumber) => {
  const cleaned = phoneNumber.replace(/[\s\-()\+]/g, '');

  if (!/^\d{6,15}$/.test(cleaned)) {
    return {
      isValid: false,
      message: 'Phone number must be 6-15 digits'
    };
  }

  return {
    isValid: true,
    cleanedNumber: cleaned
  };
};

const validateCustomFields = async (customFields = {}, userId) => {
  const errors = [];

  const userCustomFields = await CustomField.forUser(userId).lean();

  const requiredFields = userCustomFields.filter(f => f.required);

  for (const field of requiredFields) {
    const value = customFields[field.name];

    if (
      value === undefined ||
      value === null ||
      value === ''
    ) {
      errors.push(`Custom field '${field.name}' is required`);
    }
  }

  for (const [fieldName, fieldValue] of Object.entries(customFields)) {
    const fieldDefinition = userCustomFields.find(f => f.name === fieldName);

    if (!fieldDefinition) {
      errors.push(`Custom field '${fieldName}' is not defined`);
      continue;
    }

    if (
      fieldValue === null ||
      fieldValue === undefined ||
      fieldValue === ''
    ) {
      continue;
    }

    switch (fieldDefinition.type) {
      case 'number': {
        if (isNaN(fieldValue)) {
          errors.push(`Custom field '${fieldName}' must be a number`);
        } else {
          const numValue = Number(fieldValue);
          if (fieldDefinition.min_value !== null && numValue < fieldDefinition.min_value) {
            errors.push(`Custom field '${fieldName}' must be at least ${fieldDefinition.min_value}`);
          }
          if (fieldDefinition.max_value !== null && numValue > fieldDefinition.max_value) {
            errors.push(`Custom field '${fieldName}' must be at most ${fieldDefinition.max_value}`);
          }
        }
        break;
      }

      case 'text':
      case 'textarea': {
        if (typeof fieldValue !== 'string') {
          errors.push(`Custom field '${fieldName}' must be text`);
        } else {
          if (fieldDefinition.min_length !== null && fieldValue.length < fieldDefinition.min_length) {
            errors.push(`Custom field '${fieldName}' must be at least ${fieldDefinition.min_length} characters`);
          }
          if (fieldDefinition.max_length !== null && fieldValue.length > fieldDefinition.max_length) {
            errors.push(`Custom field '${fieldName}' must be at most ${fieldDefinition.max_length} characters`);
          }
        }
        break;
      }

      case 'email': {
        if (
          typeof fieldValue !== 'string' ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fieldValue)
        ) {
          errors.push(`Custom field '${fieldName}' must be a valid email`);
        }
        break;
      }

      case 'phone': {
        const phoneValidation = validatePhoneNumber(fieldValue);
        if (!phoneValidation.isValid) {
          errors.push(`Custom field '${fieldName}' ${phoneValidation.message}`);
        }
        break;
      }

      case 'date': {
        if (isNaN(Date.parse(fieldValue))) {
          errors.push(`Custom field '${fieldName}' must be a valid date`);
        }
        break;
      }

      case 'boolean': {
        if (typeof fieldValue !== 'boolean') {
          errors.push(`Custom field '${fieldName}' must be true or false`);
        }
        break;
      }

      case 'select': {
        if (!fieldDefinition.options.includes(fieldValue)) {
          errors.push(
            `Custom field '${fieldName}' must be one of: ${fieldDefinition.options.join(', ')}`
          );
        }
        break;
      }
    }
  }

  return {
    isValid: errors.length === 0,
    errors
  };
};

export const importContactsFromCSV = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'CSV file is required'
      });
    }

    const { originalname, path: filepath } = req.file;

    const fileExt = originalname.split('.').pop().toLowerCase();
    if (fileExt !== 'csv' && fileExt !== 'xlsx' && fileExt !== 'xls') {
      return res.status(400).json({
        success: false,
        message: 'Only CSV and Excel files are allowed'
      });
    }

    const userId = req.user.id;

    const importJob = await ImportJob.create({
      user_id: userId,
      original_filename: originalname,
      status: 'pending'
    });

    const contactImportQueue = getContactImportQueue();
    const job = await contactImportQueue.add('import-contacts', {
      userId,
      filepath,
      originalFilename: originalname,
      importJobId: importJob._id,
      timestamp: new Date().toISOString()
    }, {
      jobId: `import-${userId}-${Date.now()}`
    });


    return res.status(202).json({
      success: true,
      message: 'Contact import initiated. Processing in background.',
      jobId: job.id
    });

  } catch (error) {
    console.error('Error initiating contact import:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to initiate contact import',
      error: error.message
    });
  }
};

export const createContact = async (req, res) => {
  try {
    const {
      phone_number,
      name,
      source: sourceInput = 'whatsapp',
      assigned_to,
      tags = [],
      email,
      status: statusInput = 'lead',
      custom_fields = {}
    } = req.body;

    const status = statusInput === '' ? 'lead' : statusInput;
    const source = sourceInput === '' ? 'whatsapp' : sourceInput;
    const userId = req.user.owner_id;
    const requestedWorkspaceId = req.body.workspace_id || req.headers['x-workspace-id'] || null;
    if (requestedWorkspaceId) {
      if (!mongoose.Types.ObjectId.isValid(requestedWorkspaceId)) return res.status(400).json({ success: false, message: 'Invalid workspace' });
      const workspaceExists = await Workspace.exists({ _id: requestedWorkspaceId, user_id: userId, deleted_at: null });
      if (!workspaceExists) return res.status(403).json({ success: false, message: 'Workspace access is required' });
    }

    if (!phone_number || !name) {
      return res.status(400).json({
        success: false,
        message: 'Phone number and name are required'
      });
    }

    const phoneValidation = validatePhoneNumber(phone_number);
    if (!phoneValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: phoneValidation.message
      });
    }

    const cleanedPhoneNumber = phoneValidation.cleanedNumber;

    const existingContact = await Contact.findOne({
      phone_number: cleanedPhoneNumber,
      created_by: userId,
      deleted_at: null
    });

    if (existingContact) {
      return res.status(409).json({
        success: false,
        message: 'Contact with this phone number already exists'
      });
    }

    if (assigned_to) {
      if (!mongoose.Types.ObjectId.isValid(assigned_to)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid assigned_to user ID'
        });
      }

      const agentRole = await Role.findOne({ name: 'agent' });
      const assignedUser = await User.findOne({
        _id: assigned_to,
        role_id: agentRole?._id,
        deleted_at: null
      });

      if (!assignedUser) {
        return res.status(404).json({
          success: false,
          message: 'Assigned user not found or invalid role'
        });
      }
    }

    const tagValidation = await validateTags(tags, userId);
    if (!tagValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: 'Tag validation failed',
        errors: tagValidation.errors
      });
    }

    const normalizedTags = Array.isArray(tags)
      ? tags.map(tagId => new mongoose.Types.ObjectId(tagId)).filter(tagId => tagId)
      : [];

    const customFieldValidation = await validateCustomFields(custom_fields, userId);
    if (!customFieldValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: 'Custom field validation failed',
        errors: customFieldValidation.errors
      });
    }

    const contact = await Contact.create({
      phone_number: cleanedPhoneNumber,
      name: name.trim(),
      source,
      assigned_to: assigned_to || null,
      tags: normalizedTags,
      email: email ? email.trim() : null,
      status,
      custom_fields,
      user_id: userId,
      created_by: userId,
      workspace_id: requestedWorkspaceId
    });

    if (req.body.segments && Array.isArray(req.body.segments)) {
      await segmentService.updateContactSegments(contact._id, req.body.segments, userId);
    }

    return res.status(201).json({
      success: true,
      message: 'Contact created successfully',
      data: contact
    });
  } catch (error) {
    console.error('Error creating contact:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create contact',
      error: error.message
    });
  }
};

export const getContacts = async (req, res) => {
  try {
    const privacy = await getCustomerPrivacy(req);
    const {
      page = 1,
      limit,
      search = '',
      status,
      assigned_to,
      tags,
      is_unsubscribed,
      source,
      sort_by = 'created_at',
      sort_order = 'desc',
      platform,
      active_24h
    } = req.query;

    let parsedLimit = (limit === 'all' || limit === undefined) ? 0 : parseInt(limit);
    if (isNaN(parsedLimit)) parsedLimit = 10;

    let parsedPage = parseInt(page);
    if (isNaN(parsedPage) || parsedPage < 1) parsedPage = 1;

    const skip = parsedLimit === 0 ? 0 : (parsedPage - 1) * parsedLimit;
    const sortOrder = sort_order === 'asc' ? 1 : -1;

    const isSuperAdmin = req.user.role === 'super_admin';
    const userId = req.user.owner_id;

    if (isSuperAdmin) {
      const allUsers = await User.find({ deleted_at: null, _id: { $ne: userId } }).select('name email phone country_code').lean();

      const existingContactPhones = await Contact.find({ user_id: userId, deleted_at: null }).distinct('phone_number');
      const existingContactEmails = await Contact.find({ user_id: userId, deleted_at: null }).distinct('email');

      const contactsToCreate = [];
      for (const user of allUsers) {
        const phone = user.phone;
        const email = user.email;

        const hasPhone = phone && existingContactPhones.includes(phone);
        const hasEmail = email && existingContactEmails.includes(email);

        if (!hasPhone && !hasEmail) {
          contactsToCreate.push({
            name: user.name || 'User',
            email: email,
            phone_number: phone,
            user_id: userId,
            created_by: userId,
            source: 'whatsapp',
            status: 'lead'
          });
        }
      }

      if (contactsToCreate.length > 0) {
        await Contact.insertMany(contactsToCreate, { ordered: false }).catch(err => {
          if (err.code !== 11000) console.error('Bulk sync error:', err);
        });
      }
    }


    const tenantFilter = {
      $or: [
        { user_id: userId },
        { created_by: userId }
      ]
    };

    const query = {
      ...tenantFilter,
      deleted_at: null
    };

    if (search) {
      const searchRegex = { $regex: search, $options: 'i' };

      const matchingTags = await Tag.find({
        label: searchRegex,
        created_by: req.user.owner_id,
        deleted_at: null
      }).select('_id');
      const tagIds = matchingTags.map(t => t._id);

      const searchOr = [
        { name: searchRegex },
        { source: searchRegex },
        { tags: { $in: tagIds } }
      ];
      if (!privacy.hideCustomerIdentity) {
        searchOr.splice(1, 0,
          { phone_number: searchRegex },
          { email: searchRegex },
          { 'metadata.address': searchRegex },
          { 'custom_fields.address': searchRegex }
        );
      }

      query.$and = [
        tenantFilter,
        { $or: searchOr }
      ];
      delete query.$or;
    }

    if (status) {
      query.status = status;
    }

    if (assigned_to) {
      query.assigned_to = assigned_to;
    }

    if (tags) {
      const tagArray = Array.isArray(tags) ? tags : tags.split(',');
      const validTagIds = tagArray.filter(id => mongoose.Types.ObjectId.isValid(id));
      query.tags = { $in: validTagIds };
    }

    if (is_unsubscribed !== undefined) {
      query.is_unsubscribed = is_unsubscribed === 'true';
    }

    if (source) {
      query.source = source.toLowerCase();
    }

    if (platform) {
      if (platform === 'whatsapp') {
        query.phone_number = { $exists: true, $ne: '' };
      } else if (platform === 'telegram') {
        query.telegram_chat_id = { $exists: true, $ne: '' };
      } else if (platform === 'facebook') {
        query.facebook_page_scoped_id = { $exists: true, $ne: '' };
      } else if (platform === 'instagram') {
        query.instagram_scoped_id = { $exists: true, $ne: '' };
      }
    }

    if (active_24h === 'true') {
      query.last_incoming_message_at = { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) };
    }

    console.log("query", query);
    const contacts = await Contact.find(query)
      .populate('assigned_to', 'name email')
      .populate({
        path: 'tags',
        select: '_id label color'
      })
      .populate({
        path: 'segments',
        select: '_id name'
      })
      .sort({ [sort_by]: sortOrder })
      .skip(skip)
      .limit(parsedLimit)
      .lean();

    const total = await Contact.countDocuments(query);

    await segmentService.attachSegmentsToContacts(contacts, req.user.owner_id);

    return res.status(200).json({
      success: true,
      data: {
        contacts: sanitizeContactRecords(contacts, privacy.hideCustomerIdentity),
        pagination: {
          currentPage: parsedPage,
          totalPages: parsedLimit === 0 ? 1 : Math.ceil(total / parsedLimit),
          totalItems: total,
          itemsPerPage: parsedLimit === 0 ? total : parsedLimit
        }
      }
    });
  } catch (error) {
    console.error('Error fetching contacts:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch contacts',
      error: error.message
    });
  }
};

export const getContactById = async (req, res) => {
  try {
    const privacy = await getCustomerPrivacy(req);
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid contact ID'
      });
    }

    const contact = await Contact.findOne({
      _id: id,
      $or: [{ user_id: req.user.owner_id }, { created_by: req.user.owner_id }],
      deleted_at: null
    }).populate('assigned_to', 'name email')
      .populate({
        path: 'tags',
        select: '_id label color'
      }).lean();

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    await segmentService.attachSegmentsToContacts(contact, req.user.owner_id);

    return res.status(200).json({
      success: true,
      data: sanitizeContactRecord(contact, privacy.hideCustomerIdentity)
    });

  } catch (error) {
    console.error('Error fetching contact:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch contact',
      error: error.message
    });
  }
};

export const updateContact = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = req.body || {};
    const groupIds = updateData.segments;
    delete updateData.segments;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid contact ID'
      });
    }

    const contact = await Contact.findOne({
      _id: id,
      $or: [{ user_id: req.user.owner_id }, { created_by: req.user.owner_id }],
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    if (updateData.phone_number) {
      const phoneValidation = validatePhoneNumber(updateData.phone_number);
      if (!phoneValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: phoneValidation.message
        });
      }
      updateData.phone_number = phoneValidation.cleanedNumber;

      const existingContact = await Contact.findOne({
        phone_number: updateData.phone_number,
        $or: [{ user_id: req.user.owner_id }, { created_by: req.user.owner_id }],
        deleted_at: null,
        _id: { $ne: id }
      });

      if (existingContact) {
        return res.status(409).json({
          success: false,
          message: 'Another contact with this phone number already exists'
        });
      }
    }

    if (updateData.assigned_to) {
      if (!mongoose.Types.ObjectId.isValid(updateData.assigned_to)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid assigned_to user ID'
        });
      }

      const allowedRoles = await Role.find({ name: { $in: ['agent', 'user'] } });
      const allowedRoleIds = allowedRoles.map(r => r._id);

      const assignedUser = await User.findOne({
        _id: updateData.assigned_to,
        role_id: { $in: allowedRoleIds },
        deleted_at: null
      });

      if (!assignedUser) {
        return res.status(404).json({
          success: false,
          message: 'Assigned user not found or invalid role'
        });
      }
    }

    if (updateData.custom_fields) {
      const customFieldValidation = await validateCustomFields(updateData.custom_fields, req.user.owner_id);
      if (!customFieldValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: 'Custom field validation failed',
          errors: customFieldValidation.errors
        });
      }
    }

    if (updateData.tags) {
      const tagValidation = await validateTags(updateData.tags, req.user.owner_id);
      if (!tagValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: 'Tag validation failed',
          errors: tagValidation.errors
        });
      }

      updateData.tags = Array.isArray(updateData.tags)
        ? updateData.tags.map(tagId => new mongoose.Types.ObjectId(tagId)).filter(tagId => tagId)
        : [];
    }

    Object.assign(contact, updateData);
    contact.updated_by = req.user.id;
    if (!contact.user_id) {
      contact.user_id = req.user.owner_id;
    }
    await contact.save();

    if (groupIds && Array.isArray(groupIds)) {
      await segmentService.updateContactSegments(id, groupIds, req.user.owner_id);
    }

    await contact.populate('assigned_to', 'name email');
    await contact.populate({
      path: 'tags',
      select: '_id label color'
    });

    return res.status(200).json({
      success: true,
      message: 'Contact updated successfully',
      data: contact
    });
  } catch (error) {
    console.error('Error updating contact:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update contact',
      error: error.message
    });
  }
};

export const deleteContact = async (req, res) => {
  try {
    const { id } = req.params;
    console.log("called");

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid contact ID'
      });
    }

    const contact = await Contact.findOne({
      _id: id,
      $or: [{ user_id: req.user.owner_id }, { created_by: req.user.owner_id }],
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    await Contact.deleteOne({ _id: id });
    await removeChatFromQueue({ ownerId: req.user.owner_id, contactId: id });

    await segmentService.removeContactFromAllSegments(id, req.user.owner_id);

    return res.status(200).json({

      success: true,
      message: 'Contact deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting contact:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete contact',
      error: error.message
    });
  }
};

const validateAndFilterIds = (ids) => {
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return {
      isValid: false,
      message: 'Contact IDs array is required and must not be empty',
      validIds: []
    };
  }

  const validIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));

  if (validIds.length === 0) {
    return {
      isValid: false,
      message: 'No valid Contact IDs provided',
      validIds: []
    };
  }

  return {
    isValid: true,
    validIds
  };
};

export const bulkDeleteContacts = async (req, res) => {
  try {

    const { ids } = req.body;
    console.log("this called");
    const validation = validateAndFilterIds(ids);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: validation.message
      });
    }

    const { validIds } = validation;

    const existingContacts = await Contact.find({
      _id: { $in: validIds },
      $or: [{ user_id: req.user.owner_id }, { created_by: req.user.owner_id }],
      deleted_at: null
    }).select('_id');

    if (existingContacts.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No contacts found with the provided IDs'
      });
    }

    const foundIds = existingContacts.map(c => c._id.toString());
    const notFoundIds = validIds.filter(
      id => !foundIds.includes(id.toString())
    );

    const result = await Contact.deleteMany(
      { _id: { $in: foundIds } }
    );
    await Promise.all(foundIds.map((contactId) => removeChatFromQueue({ ownerId: req.user.owner_id, contactId })));

    await segmentService.removeContactFromAllSegments(foundIds, req.user.owner_id);

    const response = {

      success: true,
      message: `${result.deletedCount} contact(s) deleted successfully`,
      data: {
        deletedCount: result.deletedCount,
        deletedIds: foundIds
      }
    };

    if (notFoundIds.length > 0) {
      response.data.notFoundIds = notFoundIds;
      response.message += `, ${notFoundIds.length} contact(s) not found`;
    }

    return res.status(200).json(response);

  } catch (error) {
    console.error('Error bulk deleting contacts:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete contacts',
      error: error.message
    });
  }
};

export const getContactStats = async (req, res) => {
  try {
    const userId = req.user.owner_id;

    const totalContacts = await Contact.countDocuments({
      user_id: userId,
      deleted_at: null
    });

    const statusCounts = await Contact.aggregate([
      {
        $match: {
          user_id: new mongoose.Types.ObjectId(userId),
          deleted_at: null
        }
      },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 }
        }
      }
    ]);

    const assignedCount = await Contact.countDocuments({
      created_by: userId,
      assigned_to: { $exists: true, $ne: null },
      deleted_at: null
    });

    const unassignedCount = totalContacts - assignedCount;

    const stats = {
      total: totalContacts,
      assigned: assignedCount,
      unassigned: unassignedCount,
      by_status: statusCounts.reduce((acc, item) => {
        acc[item._id] = item.count;
        return acc;
      }, {})
    };

    return res.status(200).json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Error fetching contact stats:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch contact statistics',
      error: error.message
    });
  }
};

export const exportContacts = async (req, res) => {
  try {
    const privacy = await getCustomerPrivacy(req);
    if (privacy.hideCustomerIdentity) {
      return res.status(403).json({
        success: false,
        message: 'Contact export is unavailable while customer identity is hidden'
      });
    }
    const userId = req.user.owner_id;
    const { format = 'csv' } = req.body;

    if (!['csv', 'xlsx'].includes(format)) {
      return res.status(400).json({
        success: false,
        message: 'Format must be either csv or xlsx'
      });
    }

    const totalContacts = await Contact.countDocuments({
      user_id: userId,
      deleted_at: null
    });

    if (totalContacts === 0) {
      return res.status(400).json({
        success: false,
        message: 'No contacts found to export'
      });
    }

    const contactExportQueue = getContactExportQueue();
    const job = await contactExportQueue.add('export-contacts', {
      userId,
      format,
      timestamp: new Date().toISOString()
    }, {
      jobId: `export-${userId}-${Date.now()}`
    });

    return res.status(202).json({
      success: true,
      message: 'Contact export initiated. You will be notified when it\'s ready.',
      jobId: job.id,
      contactCount: totalContacts
    });

  } catch (error) {
    console.error('Error initiating contact export:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to initiate contact export',
      error: error.message
    });
  }
};

export const getExportStatus = async (req, res) => {
  try {
    const privacy = await getCustomerPrivacy(req);
    if (privacy.hideCustomerIdentity) {
      return res.status(403).json({ success: false, message: 'Contact export is unavailable while customer identity is hidden' });
    }
    const { jobId } = req.params;
    const userId = req.user.id;

    const contactExportQueue = getContactExportQueue();
    const job = await contactExportQueue.getJob(jobId);

    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Export job not found'
      });
    }

    if (job.data.userId !== userId) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this export job'
      });
    }

    const state = await job.getState();

    return res.status(200).json({
      success: true,
      jobId: job.id,
      state: state,
      progress: job.progress
    });

  } catch (error) {
    console.error('Error getting export status:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to get export status',
      error: error.message
    });
  }
};

export const downloadExport = async (req, res) => {
  try {
    const privacy = await getCustomerPrivacy(req);
    if (privacy.hideCustomerIdentity) {
      return res.status(403).json({ success: false, message: 'Contact export is unavailable while customer identity is hidden' });
    }
    const { filename } = req.params;
    const userId = req.user.id;

    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return res.status(400).json({
        success: false,
        message: 'Invalid filename'
      });
    }

    const exportsDir = path.join(process.cwd(), 'exports');
    const filepath = path.join(exportsDir, filename);

    if (!fs.existsSync(filepath)) {
      return res.status(404).json({
        success: false,
        message: 'Export file not found'
      });
    }

    if (!filename.includes(userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this file'
      });
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const fileStream = fs.createReadStream(filepath);
    fileStream.pipe(res);

    fileStream.on('close', () => {

    });

  } catch (error) {
    console.error('Error downloading export:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to download export',
      error: error.message
    });
  }
};


export const getContactFunnels = async (req, res) => {
  try {
    const userId = req.user.owner_id;
    const funnels = await funnelService.getFunnelsByType(userId, 'contact');
    res.status(200).json({ success: true, data: funnels });
  } catch (error) {
    console.error("Error fetching contact funnels:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getContactKanbanStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.owner_id;
    const status = await funnelService.getItemStatus(id, userId);
    res.status(200).json({ success: true, data: status });
  } catch (error) {
    console.error("Error fetching contact kanban status:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const handleContactKanbanAction = async (req, res) => {
  try {
    const userId = req.user.owner_id;
    const { globalItemId, actions } = req.body;

    let result;
    if (actions && Array.isArray(actions)) {
      result = await funnelService.processBulkActions({
        globalItemId,
        actions,
        userId,
        changedBy: req.user.id
      });
    } else {
      result = await funnelService.processAction({
        ...req.body,
        userId,
        changedBy: req.user.id
      });
    }

    res.status(200).json({ success: true, data: result, message: "Action processed successfully" });
  } catch (error) {
    console.error("Error processing contact kanban action:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export default {
  createContact,
  getContacts,
  getContactById,
  updateContact,
  deleteContact,
  bulkDeleteContacts,
  getContactStats,
  exportContacts,
  getExportStatus,
  downloadExport,
  importContactsFromCSV,
  getContactFunnels,
  getContactKanbanStatus,
  handleContactKanbanAction
};
