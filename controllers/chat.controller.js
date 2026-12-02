import { Message, ChatNote, User, Team, ChatAssignment, ChatTransfer, WhatsappConnection, Contact, Tag, WhatsappPhoneNumber, Role, ContactTag } from '../models/index.js';
import mongoose from 'mongoose';
import { getChatIdentifier } from '../utils/chat-identifier.js';
import { autoAssignChat, assignChatToSpecificAgent, emitChatAssigned, processAssignmentQueue, recordAssignmentEvent, removeChatFromQueue, resolveChatKeys } from '../utils/agent-assignment.service.js';
import { isUserOnline } from '../utils/agent-presence.js';
import { isInsideShift } from '../utils/agent-shift.js';
import { getCustomerPrivacy, sanitizeConversationList } from '../utils/customer-privacy.js';

// Hands out waiting chats in the background (an agent's slot may have freed up).
const handOutWaitingChats = (ownerId) => {
  processAssignmentQueue({ ownerId }).catch((error) => console.error('[assignment-queue] Hand-out failed:', error.message));
};

export const agentOwnsConversation = async (agentId, contact, whatsappPhoneNumberId, includeSolved = false) => {
  const identifier = getChatIdentifier(contact);
  if (!identifier) return false;
  const query = {
    $and: [
      { $or: [{ status: 'assigned' }, { status: { $exists: false } }] },
      { $or: [{ sender_number: identifier }, { receiver_number: identifier }] }
    ]
  };
  if (whatsappPhoneNumberId) query.whatsapp_phone_number_id = String(whatsappPhoneNumberId);
  if (includeSolved) {
    const latestAssignment = await ChatAssignment.findOne(query).sort({ updated_at: -1 }).select('agent_id').lean();
    return String(latestAssignment?.agent_id || '') === String(agentId);
  }
  query.agent_id = agentId;
  query.is_solved = { $ne: true };
  return Boolean(await ChatAssignment.exists(query));
};

const validateWhatsAppConnection = async (userId, preferredIdentifier = null) => {
  let query = {
    user_id: userId,
    is_active: true,
    deleted_at: null
  };

  if (preferredIdentifier) {
    if (mongoose.Types.ObjectId.isValid(preferredIdentifier)) {
      query._id = preferredIdentifier;
    } else if (typeof preferredIdentifier === 'string') {
      const cleanPhone = preferredIdentifier.replace(/\D/g, '');
      if (cleanPhone) {
        query.registred_phone_number = new RegExp(cleanPhone + '$');
      }
    }
  }

  let connection = await WhatsappConnection.findOne(query).sort({ is_primary: -1, created_at: 1 });

  // Fallback to primary / oldest active connection if specific preferred one not found
  if (!connection && preferredIdentifier) {
    connection = await WhatsappConnection.findOne({
      user_id: userId,
      is_active: true,
      deleted_at: null
    }).sort({ is_primary: -1, created_at: 1 });
  }

  if (!connection) {
    return {
      isConnected: false,
      error: 'WhatsApp Business API not connected',
      phoneNumber: null
    };
  }

  return {
    isConnected: true,
    phoneNumber: connection.registred_phone_number,
    connection
  };
};

const validateAndFilterIds = (ids) => {
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return {
      isValid: false,
      message: 'IDs array is required and must not be empty',
      validIds: []
    };
  }

  const validIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));

  if (validIds.length === 0) {
    return {
      isValid: false,
      message: 'No valid IDs provided',
      validIds: []
    };
  }

  return {
    isValid: true,
    validIds
  };
};

const fetchUniqueContactNumbers = async (myPhoneNumber) => {
  const sentMessages = await Message.distinct('recipient_number', {
    sender_number: myPhoneNumber,
    recipient_number: { $ne: null },
    deleted_at: null
  });

  const receivedMessages = await Message.distinct('sender_number', {
    recipient_number: myPhoneNumber,
    sender_number: { $ne: null },

    
    deleted_at: null
  });

  const allContactNumbers = [
    ...new Set([
      ...sentMessages.filter(Boolean),
      ...receivedMessages.filter(Boolean)
    ])
  ].filter(number => number && number !== myPhoneNumber);

  return allContactNumbers;
};

const createLabelMap = (labels) => {
  return labels.reduce((acc, item) => {
    if (!acc[item.recipient_number]) {
      acc[item.recipient_number] = [];
    }
    acc[item.recipient_number].push(item.label);
    return acc;
  }, {});
};

const fetchLastMessage = async (myPhoneNumber, contactNumber) => {
  const lastMessage = await Message.findOne({
    $or: [
      {
        sender_number: myPhoneNumber,
        recipient_number: contactNumber,
        deleted_at: null
      },
      {
        sender_number: contactNumber,
        recipient_number: myPhoneNumber,
        deleted_at: null
      }
    ]
  })
    .sort({ wa_timestamp: -1 })
    .lean();

  if (!lastMessage) {
    return null;
  }

  return {
    id: lastMessage._id.toString(),
    content: lastMessage.content,
    messageType: lastMessage.message_type,
    fileUrl: lastMessage.file_url,
    direction: lastMessage.direction,
    fromMe: lastMessage.from_me,
    createdAt: lastMessage.wa_timestamp
  };
};

const sortChatsByLastMessage = (chats) => {
  return chats.sort((a, b) => {
    if (!a.lastMessage && !b.lastMessage) return 0;
    if (!a.lastMessage) return 1;
    if (!b.lastMessage) return -1;
    return new Date(b.lastMessage.createdAt) - new Date(a.lastMessage.createdAt);
  });
};

export const getRecentChats = async (req, res) => {
  try {
    const userId = req.user.owner_id;
    const privacy = await getCustomerPrivacy(req);
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 15;
    const skip = (page - 1) * limit;

    const preferredConn = req.query.connection_id || req.query.phone_number || req.headers['x-connection-id'];
    const connectionStatus = await validateWhatsAppConnection(userId, preferredConn);
    if (!connectionStatus.isConnected) {
      return res.status(400).json({
        success: false,
        error: connectionStatus.error
      });
    }

    const myPhoneNumber = connectionStatus.phoneNumber;

    let matchQuery = {
      $or: [
        { sender_number: myPhoneNumber },
        { recipient_number: myPhoneNumber }
      ],
      deleted_at: null
    };

    if (req.user.role === 'agent') {
      const assignments = await ChatAssignment.find({
        agent_id: req.user.id,
        $or: [{ status: 'assigned' }, { status: { $exists: false } }]
      }).lean();

      const assignedNumbers = Array.from(new Set(assignments.flatMap(a => [a.sender_number, a.receiver_number])))
        .filter(num => num !== myPhoneNumber);

      matchQuery.$and = [
        {
          $or: [
            { sender_number: { $in: assignedNumbers } },
            { recipient_number: { $in: assignedNumbers } }
          ]
        }
      ];
    }

    const result = await Message.aggregate([
      { $match: matchQuery },
      { $sort: { wa_timestamp: -1 } },
      {
        $group: {
          _id: {
            $cond: [
              { $eq: ["$sender_number", myPhoneNumber] },
              "$recipient_number",
              "$sender_number"
            ]
          },
          lastMessage: { $first: "$$ROOT" }
        }
      },
      {
        $lookup: {
          from: 'contacts',
          let: { contactNum: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$phone_number", "$$contactNum"] },
                    { $eq: ["$created_by", new mongoose.Types.ObjectId(userId)] },
                    { $eq: ["$deleted_at", null] }
                  ]
                }
              }
            }
          ],
          as: 'contact'
        }
      },
      { $unwind: "$contact" },
      { $sort: { "lastMessage.wa_timestamp": -1 } },
      {
        $facet: {
          metadata: [{ $count: "total" }],
          data: [{ $skip: skip }, { $limit: limit }]
        }
      }
    ]);

    const chatsData = result[0].data;
    const total = result[0].metadata[0]?.total || 0;

    const formattedChats = chatsData.map(chat => ({
      contact: {
        id: chat.contact._id,
        number: chat._id,
        name: chat.contact.name || chat._id,
        avatar: chat.contact.avatar || null,
        labels: [],
        chat_status: chat.contact.chat_status || 'open'
      },
      lastMessage: chat.lastMessage
    }));

    return res.json({
      success: true,
      data: sanitizeConversationList(formattedChats, privacy.hideCustomerIdentity),
      pagination: {
        total,
        page,
        limit,
        hasMore: total > skip + chatsData.length
      }
    });
  } catch (error) {
    console.error('Error fetching recent chats:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch recent chats',
      message: error.message
    });
  }
};


export const addTag = async (req, res) => {
  try {
    const { contact_id, tag_id } = req.body;
    console.log("contact_id" , contact_id);
    console.log("tag_id" , tag_id);

    if (!contact_id || !tag_id) {
      return res.status(400).json({
        success: false,
        message: 'Contact ID and tag ID are required'
      });
    }

    const userId = req.user.owner_id;

    const contact = await Contact.findOne({
      _id: contact_id,
      created_by: userId,
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }
    if (req.user.role === 'agent' && !await agentOwnsConversation(req.user.id, contact, req.body.whatsapp_phone_number_id)) return res.status(403).json({ success: false, message: 'You can only change conversations assigned to you' });

    const tag = await Tag.findOne({
      _id: tag_id,
      created_by: userId,
      deleted_at: null
    });

    if (!tag) {
      return res.status(404).json({
        success: false,
        message: 'Tag not found'
      });
    }

    const existingTag = await ContactTag.findOne({
      contact_id: contact_id,
      tag_id: tag_id,
      deleted_at: null
    });

    if (existingTag) {
      return res.status(409).json({
        success: false,
        message: 'Tag already assigned to this contact'
      });
    }

    const newTagAssignment = await ContactTag.create({
      contact_id: contact_id,
      tag_id: tag_id
    });

    if (!contact.tags.includes(tag_id)) {
      contact.tags.push(tag_id);
      if (!contact.user_id) {
        contact.user_id = userId;
      }
      await contact.save();
    }

    await tag.incrementUsage();

    return res.status(201).json({
      success: true,
      message: 'Tag assigned successfully',
      data: {
        id: newTagAssignment._id.toString(),
        contactId: newTagAssignment.contact_id,
        tagId: newTagAssignment.tag_id,
        createdAt: newTagAssignment.created_at
      }
    });
  } catch (error) {
    console.error('Error adding tag:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to add tag',
      error: error.message
    });
  }
};

export const deleteTag = async (req, res) => {
  try {
    const { tagId, contactId } = req.body;

    if (!tagId || !contactId) {
      return res.status(400).json({
        success: false,
        message: 'tagId and contactId are required'
      });
    }

    const userId = req.user.owner_id;

    const contact = await Contact.findOne({
      _id: contactId,
      created_by: userId,
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found or unauthorized'
      });
    }
    if (req.user.role === 'agent' && !await agentOwnsConversation(req.user.id, contact, req.body.whatsapp_phone_number_id)) return res.status(403).json({ success: false, message: 'You can only change conversations assigned to you' });

    const tag = await Tag.findById(tagId);
    if (!tag) {
      return res.status(404).json({
        success: false,
        message: 'Tag not found'
      });
    }

    const tagIndex = contact.tags.indexOf(tagId);
    if (tagIndex === -1) {
      return res.status(404).json({
        success: false,
        message: 'Tag is not assigned to this contact'
      });
    }

    contact.tags.splice(tagIndex, 1);
    if (!contact.user_id) {
      contact.user_id = userId;
    }
    await contact.save();

    await tag.decrementUsage();

    await ContactTag.deleteOne({
      contact_id: contactId,
      tag_id: tagId
    });

    return res.status(200).json({
      success: true,
      message: 'Tag removed from contact successfully',
      data: {
        contactId: contact._id,
        tagId: tag._id
      }
    });
  } catch (error) {
    console.error('Error removing tag from contact:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to remove tag from contact',
      error: error.message
    });
  }
};

export const addNote = async (req, res) => {
  try {
    const { contact_id, whatsapp_phone_number_id, note } = req.body;

    if (!contact_id || !whatsapp_phone_number_id || !note) {
      return res.status(400).json({
        success: false,
        message: 'Contact ID, WhatsApp phone number ID, and note are required'
      });
    }

    if (note.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Note cannot be empty'
      });
    }

    const userId = req.user.owner_id;

    const contact = await Contact.findOne({
      _id: contact_id,
      created_by: userId,
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }
    if (req.user.role === 'agent' && !await agentOwnsConversation(req.user.id, contact, whatsapp_phone_number_id)) return res.status(403).json({ success: false, message: 'You can only change conversations assigned to you' });

    let phoneIdToSave = null;
    if (mongoose.Types.ObjectId.isValid(whatsapp_phone_number_id)) {
      const whatsappPhoneNumber = await WhatsappPhoneNumber.findOne({
        _id: whatsapp_phone_number_id,
        user_id: userId,
        deleted_at: null
      });

      if (!whatsappPhoneNumber) {
        return res.status(404).json({
          success: false,
          message: 'WhatsApp phone number not found'
        });
      }
      phoneIdToSave = whatsapp_phone_number_id;
    }

    const newNote = await ChatNote.create({
      contact_id: contact_id,
      whatsapp_phone_number_id: phoneIdToSave,
      note: note.trim()
    });

    return res.status(201).json({
      success: true,
      message: 'Note added successfully',
      data: {
        id: newNote._id.toString(),
        contactId: newNote.contact_id,
        whatsappPhoneNumberId: newNote.whatsapp_phone_number_id,
        note: newNote.note,
        createdAt: newNote.created_at
      }
    });
  } catch (error) {
    console.error('Error adding note:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to add note',
      error: error.message
    });
  }
};

export const deleteNote = async (req, res) => {
  try {
    const { ids } = req.body;

    const validation = validateAndFilterIds(ids);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: validation.message
      });
    }

    const { validIds } = validation;
    const userId = req.user.owner_id;

    const existingNotes = await ChatNote.find({
      _id: { $in: validIds },
      deleted_at: null
    }).populate('contact_id');

    if (existingNotes.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No chat notes found with the provided IDs'
      });
    }

    const userContactIds = existingNotes
      .map(note => note.contact_id?._id?.toString())
      .filter(id => id);

    const userContacts = await Contact.find({
      _id: { $in: userContactIds },
      created_by: userId,
      deleted_at: null
    });

    const userContactIdSet = new Set(userContacts.map(c => c._id.toString()));
    const validNotes = existingNotes.filter(note =>
      note.contact_id && userContactIdSet.has(note.contact_id._id.toString())
    );

    if (validNotes.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'No authorized chat notes found'
      });
    }

    if (req.user.role === 'agent') {
      const ownership = await Promise.all(userContacts.map((contact) => agentOwnsConversation(req.user.id, contact, req.body.whatsapp_phone_number_id)));
      if (ownership.some((owned) => !owned)) return res.status(403).json({ success: false, message: 'You can only change conversations assigned to you' });
    }

    const foundIds = validNotes.map(note => note._id.toString());
    const notFoundIds = validIds.filter(id => !foundIds.includes(id.toString()));

    const deleteResult = await ChatNote.deleteMany({ _id: { $in: foundIds } });

    const response = {
      success: true,
      message: `${deleteResult.deletedCount} chat note(s) deleted successfully`,
      data: {
        deletedCount: deleteResult.deletedCount,
        deletedIds: foundIds
      }
    };

    if (notFoundIds.length > 0) {
      response.data.notFoundIds = notFoundIds;
      response.message += `, ${notFoundIds.length} note(s) not found or unauthorized`;
    }

    return res.status(200).json(response);
  } catch (error) {
    console.error('Error deleting notes:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete notes',
      error: error.message
    });
  }
};

export const getChatLabels = async (req, res) => {
  try {
    const { contactNumber } = req.params;
    const userId = req.user.owner_id;

    if (!contactNumber) {
      return res.status(400).json({
        success: false,
        message: 'Contact number is required'
      });
    }

    const preferredConn = req.query.connection_id || req.headers['x-connection-id'];
    const connectionStatus = await validateWhatsAppConnection(userId, preferredConn);
    if (!connectionStatus.isConnected) {
      return res.status(400).json({
        success: false,
        message: connectionStatus.error
      });
    }

       return res.status(200).json({
      success: true,
      data: []
    });
  } catch (error) {
    console.error('Error fetching chat labels:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch chat labels',
      error: error.message
    });
  }
};

export const getChatTags = async (req, res) => {
  try {
    const userId = req.user.owner_id;
    const { contact_id } = req.query;

    if (!contact_id) {
      return res.status(400).json({
        success: false,
        message: 'Contact ID is required'
      });
    }

    const contact = await Contact.findOne({
      _id: contact_id,
      created_by: userId,
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    const contactTags = await ContactTag.find({
      contact_id: contact_id,
      deleted_at: null
    })
      .populate({
        path: 'tag_id',
        select: '_id label color'
      })
      .select('_id contact_id tag_id created_at');

    const tags = contactTags.map(ct => ({
      id: ct._id.toString(),
      tag: ct.tag_id,
      createdAt: ct.created_at
    }));

    return res.status(200).json({
      success: true,
      message: 'Chat tags retrieved successfully',
      data: {
        tags,
        count: tags.length
      }
    });
  } catch (error) {
    console.error('Error getting chat tags:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to get chat tags',
      error: error.message
    });
  }
};

export const getChatNotes = async (req, res) => {
  try {
    const { contactNumber } = req.params;
    const userId = req.user.owner_id;

    if (!contactNumber) {
      return res.status(400).json({
        success: false,
        message: 'Contact number is required'
      });
    }

    const preferredConn = req.query.connection_id || req.headers['x-connection-id'];
    const connectionStatus = await validateWhatsAppConnection(userId, preferredConn);
    if (!connectionStatus.isConnected) {
      return res.status(400).json({
        success: false,
        message: connectionStatus.error
      });
    }

    const myPhoneNumber = connectionStatus.phoneNumber;

    const notes = await ChatNote.find({
      sender_number: myPhoneNumber,
      recipient_number: contactNumber,
      deleted_at: null
    })
      .select('note created_at')
      .sort({ created_at: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: notes
    });
  } catch (error) {
    console.error('Error fetching chat notes:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch chat notes',
      error: error.message
    });
  }
};

const transferOwnerId = (req) => req.user.owner_id || req.user.id;

const ownedContactFilter = (ownerId, contactId) => ({
  _id: contactId,
  deleted_at: null,
  $or: [{ created_by: ownerId }, { user_id: ownerId }]
});

export const getConversationTransferOptions = async (req, res) => {
  try {
    const ownerId = transferOwnerId(req);
    const agentRole = await Role.findOne({ name: 'agent' }).select('_id').lean();
    const [teams, agents] = await Promise.all([
      Team.find({ user_id: ownerId, status: 'active', deleted_at: null })
        .select('name description')
        .sort({ sort_order: 1, name: 1 })
        .lean(),
      agentRole
        ? User.find({ created_by: ownerId, role_id: agentRole._id, status: true, deleted_at: null })
            .select('name email phone team_id availability_status shift_id')
            .populate('team_id', 'name')
            .populate('shift_id')
            .sort({ name: 1 })
            .lean()
        : []
    ]);

    return res.json({
      success: true,
      data: {
        teams,
        agents: agents.map((agent) => ({
          _id: agent._id,
          name: agent.name,
          email: agent.email,
          phone: agent.phone,
          team_id: agent.team_id,
          availability_status: agent.availability_status,
          is_online: isUserOnline(agent._id),
          is_on_shift: isInsideShift(agent.shift_id)
        }))
      }
    });
  } catch (error) {
    console.error('Error loading conversation transfer options:', error);
    return res.status(500).json({ success: false, message: 'Failed to load transfer destinations' });
  }
};

export const transferConversation = async (req, res) => {
  try {
    const { contact_id, whatsapp_phone_number_id, destination_type, agent_id, team_id, note } = req.body;
    const ownerId = transferOwnerId(req);

    if (!mongoose.Types.ObjectId.isValid(contact_id) || !whatsapp_phone_number_id) {
      return res.status(400).json({ success: false, message: 'Invalid conversation' });
    }
    if (!['agent', 'team'].includes(destination_type)) {
      return res.status(400).json({ success: false, message: 'Choose an agent or department' });
    }
    if (typeof note === 'string' && note.trim().length > 500) {
      return res.status(400).json({ success: false, message: 'Transfer note cannot exceed 500 characters' });
    }

    const contact = await Contact.findOne(ownedContactFilter(ownerId, contact_id)).lean();
    if (!contact) return res.status(404).json({ success: false, message: 'Conversation not found' });

    if (mongoose.Types.ObjectId.isValid(String(whatsapp_phone_number_id))) {
      const phone = await WhatsappPhoneNumber.findOne({
        _id: whatsapp_phone_number_id,
        user_id: ownerId,
        deleted_at: null
      }).lean();
      if (!phone) return res.status(403).json({ success: false, message: 'Conversation connection is not available' });
    }

    const keys = await resolveChatKeys({ contact, contactId: contact._id, whatsappPhoneNumberId: whatsapp_phone_number_id, ownerId });
    if (!keys) return res.status(400).json({ success: false, message: 'Could not resolve this conversation' });

    const currentAssignment = await ChatAssignment.findOne(keys.chatMatch).sort({ updated_at: -1 });
    const previousAgentId = currentAssignment?.agent_id || null;
    if (req.user.role === 'agent' && String(currentAssignment?.agent_id || '') !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'You can only transfer conversations assigned to you' });
    }

    const previousAgent = currentAssignment?.agent_id
      ? await User.findOne({ _id: currentAssignment.agent_id, created_by: ownerId }).select('team_id').lean()
      : null;

    let targetAgent = null;
    let targetTeam = null;
    let result;

    if (destination_type === 'agent') {
      if (!mongoose.Types.ObjectId.isValid(agent_id)) {
        return res.status(400).json({ success: false, message: 'Invalid destination agent' });
      }
      const agentRole = await Role.findOne({ name: 'agent' }).select('_id').lean();
      targetAgent = agentRole ? await User.findOne({ _id: agent_id, created_by: ownerId, role_id: agentRole._id, status: true, deleted_at: null })
        .select('_id team_id name')
        .lean() : null;
      if (!targetAgent) return res.status(404).json({ success: false, message: 'Destination agent is not available' });
      if (String(currentAssignment?.agent_id || '') === String(targetAgent._id)) {
        return res.status(409).json({ success: false, message: 'Conversation is already assigned to this agent' });
      }
      result = await assignChatToSpecificAgent({
        ownerId,
        agentId: targetAgent._id,
        contact,
        contactId: contact._id,
        whatsappPhoneNumberId: whatsapp_phone_number_id,
        source: 'transfer'
      });
      if (!result.assigned) return res.status(409).json({ success: false, message: 'Conversation could not be transferred to this agent' });
    } else {
      if (!mongoose.Types.ObjectId.isValid(team_id)) {
        return res.status(400).json({ success: false, message: 'Invalid destination department' });
      }
      targetTeam = await Team.findOne({ _id: team_id, user_id: ownerId, status: 'active', deleted_at: null })
        .select('_id name')
        .lean();
      if (!targetTeam) return res.status(404).json({ success: false, message: 'Destination department is not available' });

      result = await autoAssignChat({
        ownerId,
        contact,
        contactId: contact._id,
        whatsappPhoneNumberId: whatsapp_phone_number_id,
        teamId: targetTeam._id,
        source: 'transfer',
        forceReassign: true
      });
      if (!result.assigned && !result.queued) {
        return res.status(409).json({ success: false, message: 'This department has no active agents' });
      }
      if (result.assigned) {
        targetAgent = await User.findById(result.agentId).select('_id team_id name').lean();
      } else if (currentAssignment) {
        currentAssignment.status = 'unassigned';
        currentAssignment.agent_id = null;
        await currentAssignment.save();
      }
    }

    const updatedAssignment = await ChatAssignment.findOne(keys.chatMatch).sort({ updated_at: -1 }).lean();
    const transfer = await ChatTransfer.create({
      user_id: ownerId,
      contact_id: contact._id,
      chat_assignment_id: updatedAssignment?._id || currentAssignment?._id || null,
      whatsapp_phone_number_id: String(whatsapp_phone_number_id),
      from_agent_id: previousAgentId,
      from_team_id: previousAgent?.team_id || null,
      to_agent_id: targetAgent?._id || null,
      to_team_id: targetTeam?._id || targetAgent?.team_id || null,
      transferred_by: req.user.id,
      destination_type,
      status: result.queued ? 'queued' : 'assigned',
      note: typeof note === 'string' && note.trim() ? note.trim() : null
    });

    return res.status(result.queued ? 202 : 200).json({
      success: true,
      message: result.queued
        ? `Conversation is waiting for an available agent in ${targetTeam.name}`
        : `Conversation transferred to ${targetAgent.name}`,
      data: {
        transfer_id: transfer._id,
        status: transfer.status,
        agent: targetAgent ? { _id: targetAgent._id, name: targetAgent.name } : null,
        team: targetTeam ? { _id: targetTeam._id, name: targetTeam.name } : null
      }
    });
  } catch (error) {
    console.error('Error transferring conversation:', error);
    return res.status(500).json({ success: false, message: 'Failed to transfer conversation' });
  }
};

export const assignChatToAgent = async (req, res) => {
  try {
    const { contact_id, whatsapp_phone_number_id, agent_id, chatbot_id } = req.body;
    const adminId = req.user.owner_id;
    if (req.user.role === 'agent') return res.status(403).json({ success: false, message: 'Use Transfer to move an assigned conversation' });

    if (!contact_id || !whatsapp_phone_number_id || (!agent_id && !chatbot_id)) {
      return res.status(400).json({
        success: false,
        message: 'contact_id, whatsapp_phone_number_id, and either agent_id or chatbot_id are required'
      });
    }

    const contact = await Contact.findOne({ _id: contact_id, created_by: adminId, deleted_at: null });
    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    if (agent_id) {
      if (!mongoose.Types.ObjectId.isValid(agent_id)) return res.status(400).json({ success: false, message: 'Invalid agent' });
      const agentRole = await Role.findOne({ name: 'agent', deleted_at: null }).select('_id').lean();
      const targetAgent = agentRole ? await User.findOne({ _id: agent_id, created_by: adminId, role_id: agentRole._id, status: true, deleted_at: null }).select('_id').lean() : null;
      if (!targetAgent) return res.status(404).json({ success: false, message: 'Agent is not available' });
    }

    let businessPhoneNumber = whatsapp_phone_number_id;
    let actualPhoneId = whatsapp_phone_number_id;

    if (mongoose.Types.ObjectId.isValid(whatsapp_phone_number_id)) {
      const phoneNumber = await WhatsappPhoneNumber.findOne({
        _id: whatsapp_phone_number_id,
        user_id: adminId,
        deleted_at: null
      });

      if (!phoneNumber) {
        return res.status(404).json({
          success: false,
          message: 'WhatsApp phone number not found or you do not own it'
        });
      }
      businessPhoneNumber = phoneNumber.display_phone_number;
    }

    const contactPhoneNumber = getChatIdentifier(contact);
    const sender_number = contactPhoneNumber;
    const receiver_number = businessPhoneNumber;

    if (!sender_number) {
      return res.status(400).json({
        success: false,
        message: 'Could not resolve contact identifier (phone_number or platform scoped id)'
      });
    }

    const chatMatch = {
      $or: [
        { sender_number: contactPhoneNumber, receiver_number: businessPhoneNumber },
        { sender_number: businessPhoneNumber, receiver_number: contactPhoneNumber }
      ]
    };
    const existingAssignment = await ChatAssignment.findOne({
      whatsapp_phone_number_id: actualPhoneId,
      ...chatMatch
    });

    let assignment;

    if (existingAssignment) {
      const assignmentChanged = String(existingAssignment.agent_id || '') !== String(agent_id || '') || existingAssignment.status !== 'assigned' || existingAssignment.is_solved;
      existingAssignment.agent_id = agent_id;
      existingAssignment.assigned_by = req.user.id;
      existingAssignment.status = 'assigned';
      // Assigning someone reopens the chat, so auto-assignment won't move it away from them.
      existingAssignment.is_solved = false;
      existingAssignment.updated_at = new Date();

      assignment = await existingAssignment.save();
      if (agent_id && assignmentChanged) {
        await recordAssignmentEvent({ ownerId: adminId, contactId: contact._id, assignmentId: assignment._id, agentId: agent_id, source: 'manual' });
      }

      if (agent_id) {
        emitChatAssigned({ ownerId: adminId, agentId: agent_id, contact, whatsappPhoneNumberId: actualPhoneId, source: 'manual' });
      }
      await removeChatFromQueue({ ownerId: adminId, contactId: contact._id, whatsappPhoneNumberId: actualPhoneId });

      return res.status(200).json({
        success: true,
        message: 'Chat reassigned successfully',
        data: assignment
      });
    } else {
      assignment = await ChatAssignment.create({
        sender_number,
        receiver_number,
        agent_id: agent_id || null,
        chatbot_id: chatbot_id || null,
        assigned_by: req.user.id,
        whatsapp_phone_number_id: actualPhoneId,
        status: 'assigned'
      });
      if (agent_id) {
        await recordAssignmentEvent({ ownerId: adminId, contactId: contact._id, assignmentId: assignment._id, agentId: agent_id, source: 'manual' });
      }
    }

    if (agent_id) {
      emitChatAssigned({ ownerId: adminId, agentId: agent_id, contact, whatsappPhoneNumberId: actualPhoneId, source: 'manual' });
    }
    await removeChatFromQueue({ ownerId: adminId, contactId: contact._id, whatsappPhoneNumberId: actualPhoneId });

    return res.status(201).json({
      success: true,
      message: 'Chat assigned successfully',
      data: assignment
    });

  } catch (error) {
    console.error('Error assigning chat:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
      error: error.message
    });
  }
};

export const unassignChatFromAgent = async (req, res) => {
  try {
    const { contact_id, whatsapp_phone_number_id } = req.body;
    const adminId = req.user.owner_id;

    if (!contact_id || !whatsapp_phone_number_id) {
      return res.status(400).json({
        success: false,
        message: 'contact_id and whatsapp_phone_number_id are required'
      });
    }

    const contact = await Contact.findById(contact_id);
    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    if (req.user.role === 'agent' && !await agentOwnsConversation(req.user.id, contact, whatsapp_phone_number_id)) {
      return res.status(403).json({ success: false, message: 'You can only change conversations assigned to you' });
    }

    let businessPhoneNumber = whatsapp_phone_number_id;
    let actualPhoneId = whatsapp_phone_number_id;

    if (mongoose.Types.ObjectId.isValid(whatsapp_phone_number_id)) {
      const phoneNumber = await WhatsappPhoneNumber.findOne({
        _id: whatsapp_phone_number_id,
        user_id: adminId,
        deleted_at: null
      });

      if (!phoneNumber) {
        return res.status(404).json({
          success: false,
          message: 'WhatsApp phone number not found or you do not own it'
        });
      }
      businessPhoneNumber = phoneNumber.display_phone_number;
    }

    const contactPhoneNumber = getChatIdentifier(contact);
    
    if (!contactPhoneNumber) {
      return res.status(400).json({
        success: false,
        message: 'Could not resolve contact identifier (phone_number or platform scoped id)'
      });
    }

    const chatMatch = {
      $or: [
        { sender_number: contactPhoneNumber, receiver_number: businessPhoneNumber },
        { sender_number: businessPhoneNumber, receiver_number: contactPhoneNumber }
      ]
    };

    const assignment = await ChatAssignment.findOne({
      whatsapp_phone_number_id: actualPhoneId,
      ...chatMatch,
      status: 'assigned'
    });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: 'No active assignment found for this chat'
      });
    }

    assignment.status = 'unassigned';
    assignment.updated_at = new Date();
    await assignment.save();
    handOutWaitingChats(adminId);

    return res.status(200).json({
      success: true,
      message: 'Chat unassigned from agent successfully',
      data: assignment
    });
  } catch (error) {
    console.error('Error unassigning chat:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to unassign chat',
      error: error.message
    });
  }
};

export const updateChatStatus = async (req, res) => {
  try {
    const { contact_id, status, whatsapp_phone_number_id } = req.body;
    const userId = req.user.owner_id;

    if (!contact_id || !status || !whatsapp_phone_number_id) {
      return res.status(400).json({
        success: false,
        message: 'contact_id, status and whatsapp_phone_number_id are required'
      });
    }
    if (!['open', 'resolved'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be open or resolved' });
    }

    const contact = await Contact.findOne({
      _id: contact_id,
      created_by: userId,
      deleted_at: null
    });

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: 'Contact not found'
      });
    }

    if (req.user.role === 'agent' && !await agentOwnsConversation(req.user.id, contact, whatsapp_phone_number_id, status === 'open')) {
      return res.status(403).json({ success: false, message: 'You can only change conversations assigned to you' });
    }

    if (!mongoose.Types.ObjectId.isValid(whatsapp_phone_number_id)) {
      return res.status(400).json({ success: false, message: 'A valid WhatsApp phone number is required' });
    }
    const phoneNumber = await WhatsappPhoneNumber.findOne({
      _id: whatsapp_phone_number_id,
      user_id: userId,
      deleted_at: null
    });
    if (!phoneNumber) {
      return res.status(400).json({ success: false, message: 'A valid WhatsApp phone number is required' });
    }

    const ownerAgentIds = await User.find({ created_by: userId, deleted_at: null }).distinct('_id');
    const workspaceAssigneeIds = [userId, ...ownerAgentIds];

    contact.chat_status = status;
    contact.resolved_at = status === 'resolved' ? new Date() : null;
    await contact.save();

    if (status === 'resolved') {
      await removeChatFromQueue({ ownerId: userId, contactId: contact._id });
    }

    const chatIdentifier = getChatIdentifier(contact);
    const myPhoneNumber = phoneNumber ? phoneNumber.display_phone_number : whatsapp_phone_number_id;
    if (!chatIdentifier) {
      // nothing to update
    } else if (status === 'resolved') {
      await ChatAssignment.updateMany(
        {
          ...(whatsapp_phone_number_id ? { whatsapp_phone_number_id: String(whatsapp_phone_number_id) } : {}),
          agent_id: { $in: workspaceAssigneeIds },
          $and: [
            { $or: [{ sender_number: chatIdentifier }, { receiver_number: chatIdentifier }] },
            { $or: [{ status: 'assigned' }, { status: { $exists: false } }] }
          ]
        },
        { is_solved: true }
      );
    } else {
      const latestAssignment = await ChatAssignment.findOne({
        whatsapp_phone_number_id: String(whatsapp_phone_number_id),
        agent_id: { $in: workspaceAssigneeIds },
        $or: [
          { sender_number: chatIdentifier, receiver_number: myPhoneNumber },
          { sender_number: myPhoneNumber, receiver_number: chatIdentifier }
        ],
        status: 'assigned'
      }).sort({ updated_at: -1 }).select('_id');
      if (latestAssignment) {
        await ChatAssignment.updateOne({ _id: latestAssignment._id }, { is_solved: false });
      }
    }

    if (status === 'resolved') handOutWaitingChats(userId);

    const agentName = req.user.name || 'Admin';

    await Message.create({
      contact_id: contact._id,
      user_id: req.user.id,
      content: `Chat marked as ${status} by ${agentName}`,
      message_type: 'system_messages',
      direction: 'outbound',
      from_me: true,
      sender_number: myPhoneNumber,
      recipient_number: contact.phone_number,
      wa_timestamp: new Date()
    });

    return res.status(200).json({
      success: true,
      message: `Chat status updated to ${status}`,
      data: contact
    });
  } catch (error) {
    console.error('Error updating chat status:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update chat status',
      error: error.message
    });
  }
};

export default {
  getRecentChats,
  addTag,
  deleteTag,
  addNote,
  deleteNote,
  getChatTags,
  getChatNotes,
  assignChatToAgent,
  unassignChatFromAgent,
  updateChatStatus
};
