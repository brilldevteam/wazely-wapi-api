import { User, Team, Role, AgentShift } from '../models/index.js';
import { isInsideShift } from '../utils/agent-shift.js';
import mongoose from 'mongoose';
import { updateSocketPrivacy } from '../utils/socket-security.js';
import { isUserOnline } from '../utils/agent-presence.js';

// Never send login secrets to the browser.
const PRIVATE_USER_FIELDS = '-password -reset_password_token -reset_password_expires';
import bcrypt from 'bcryptjs';
import * as funnelService from '../services/funnel.service.js';
import { sendAccountCredentialsEmail } from '../utils/account-credentials-email.js';
import { retireDeletedUsersWithEmail } from '../utils/user-email-lifecycle.js';


const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const DEFAULT_SORT_FIELD = 'created_at';
const DEFAULT_SORT_ORDER = -1;
const BCRYPT_SALT_ROUNDS = 10;

const ALLOWED_SORT_FIELDS = [
    '_id',
    'name',
    'email',
    'status',
    'created_at',
    'updated_at'
];

const SORT_ORDER = {
    ASC: 1,
    DESC: -1
};


const parsePaginationParams = (query) => {
    const page = Math.max(1, parseInt(query.page) || DEFAULT_PAGE);
    const limit = Math.max(1, Math.min(100, parseInt(query.limit) || DEFAULT_LIMIT));
    const skip = (page - 1) * limit;

    return { page, limit, skip };
};


const parseSortParams = (query) => {
    const sortField = ALLOWED_SORT_FIELDS.includes(query.sort_by)
        ? query.sort_by
        : DEFAULT_SORT_FIELD;

    const sortOrder = query.sort_order?.toUpperCase() === 'ASC'
        ? SORT_ORDER.ASC
        : SORT_ORDER.DESC;

    return { sortField, sortOrder };
};

const buildSearchQuery = (searchTerm) => {
    if (!searchTerm || searchTerm.trim() === '') {
        return {};
    }

    const sanitizedSearch = searchTerm.trim();

    return {
        $or: [
            { name: { $regex: sanitizedSearch, $options: 'i' } },
            { email: { $regex: sanitizedSearch, $options: 'i' } },
            { country_code: { $regex: sanitizedSearch, $options: 'i' } },
            { phone: { $regex: sanitizedSearch, $options: 'i' } },
            { 'team_id.name': { $regex: sanitizedSearch, $options: 'i' } }
        ]
    };
};

const validateAgentData = (data, isUpdate = false) => {
    const { name, email, password, country_code, phone, team_id } = data;

    if (!name || name.trim() === '') {
        return {
            isValid: false,
            message: 'Name is required and cannot be empty'
        };
    }

    if (!email || email.trim() === '') {
        return {
            isValid: false,
            message: 'Email is required and cannot be empty'
        };
    }

    if (!isUpdate && (!password || password.trim() === '')) {
        return {
            isValid: false,
            message: 'Password is required and cannot be empty'
        };
    }

    if (!country_code || country_code === '') {
        return {
            isValid: false,
            message: 'Country Code is required and cannot be empty'
        };
    }

    if (!phone || phone.trim() === '') {
        return {
            isValid: false,
            message: 'Phone is required and cannot be empty'
        };
    }

    if (phone.trim().length < 6 || phone.trim().length > 15) {
        return {
            isValid: false,
            message: 'Phone must be between 6 and 15 digits'
        };
    }

    if (!team_id || team_id === '') {
        return {
            isValid: false,
            message: 'Team ID is required and cannot be empty'
        };
    }

    return { isValid: true };
};

const validateAndFilterIds = (ids) => {
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return {
            isValid: false,
            message: 'AGENT IDs array is required and must not be empty',
            validIds: []
        };
    }

    const validIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));

    if (validIds.length === 0) {
        return {
            isValid: false,
            message: 'No valid AGENT IDs provided',
            validIds: []
        };
    }

    return {
        isValid: true,
        validIds
    };
};

const buildDuplicateAgentQuery = ({ email, phone, ownerId, excludeId = null }) => {
    const query = {
        deleted_at: null,
        $or: [
            { email },
            { phone, created_by: ownerId }
        ]
    };
    if (excludeId) query._id = { $ne: excludeId };
    return query;
};

const getDuplicateAgentMessage = (duplicateAgent, normalizedEmail) =>
    duplicateAgent?.email === normalizedEmail
        ? 'A user with this email already exists'
        : 'AGENT with this phone already exists';

const duplicateKeyResponse = (error, res) => {
    if (error?.code !== 11000) return null;
    const duplicateField = Object.keys(error.keyPattern || error.keyValue || {})[0];
    const fieldLabel = duplicateField === 'email' ? 'email' : duplicateField === 'phone' ? 'phone' : 'value';
    return res.status(409).json({
        success: false,
        message: `A user with this ${fieldLabel} already exists`
    });
};

const getOwnerId = (user) => user?.owner_id || user?._id || user?.id;

export const getAllAgents = async (req, res) => {
    try {
        const { page, limit, skip } = parsePaginationParams(req.query);
        const { sortField, sortOrder } = parseSortParams(req.query);
        const searchTerm = req.query.search || '';

        const role = await Role.findOne({ name: 'agent' });
        const baseQuery = {
            role_id: role?._id,
            deleted_at: null
        };

        if (req.user.role !== 'super_admin') {
            baseQuery.created_by = req.user._id;
        }

        const searchQuery = buildSearchQuery(searchTerm);

        const finalQuery = {
            ...baseQuery,
            ...searchQuery
        };

        const totalCount = await User.countDocuments(finalQuery);

        const agentDocs = await User.find(finalQuery)
            .select(PRIVATE_USER_FIELDS)
            .sort({ [sortField]: sortOrder })
            .skip(skip)
            .limit(limit)
            .populate('team_id', 'name')
            .populate('shift_id', 'name timezone status monday tuesday wednesday thursday friday saturday sunday deleted_at')
            .lean();

        // Live online state (the saved value can lag by the offline grace period).
        const agents = agentDocs.map((agent) => ({
            ...agent,
            is_online: isUserOnline(agent._id),
            availability_status: agent.availability_status || 'available',
            is_on_shift: isInsideShift(agent.shift_id)
        }));

        return res.status(200).json({
            success: true,
            data: {
                agents,
                pagination: {
                    currentPage: page,
                    totalPages: Math.ceil(totalCount / limit),
                    totalItems: totalCount,
                    itemsPerPage: limit
                }
            }
        });
    } catch (error) {
        console.error('Error retrieving AGENTs:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve AGENTs',
            error: error.message
        });
    }
};

export const createAgent = async (req, res) => {
    try {

        const { name, email, password, note, country_code, phone, team_id, shift_id, status, is_phoneno_hide } = req.body;
        const normalizedEmail = email?.trim().toLowerCase();
        const normalizedPhone = phone?.trim();
        const ownerId = getOwnerId(req.user);

        const validation = validateAgentData({ name, email, password, country_code, phone, team_id }, false);
        if (!validation.isValid) {
            return res.status(400).json({
                success: false,
                message: validation.message
            });
        }

        if (!mongoose.Types.ObjectId.isValid(team_id)) {
            return res.status(400).json({ success: false, message: 'Invalid team' });
        }

        const team = await Team.findOne({
            _id: team_id,
            user_id: ownerId,
            status: 'active',
            deleted_at: null
        });

        if (!team) {
            return res.status(404).json({
                success: false,
                message: 'Team not found'
            });
        }

        let shift = null;
        if (shift_id) {
            if (!mongoose.Types.ObjectId.isValid(shift_id)) return res.status(400).json({ success: false, message: 'Invalid shift' });
            shift = await AgentShift.findOne({ _id: shift_id, user_id: ownerId, deleted_at: null });
            if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });
        }

        const role = await Role.findOne({
            name: 'agent'
        });

        if (!role) {
            return res.status(404).json({
                success: false,
                message: 'Role not found'
            });
        }

        await retireDeletedUsersWithEmail(User, normalizedEmail);
        const duplicateAgent = await User.findOne(buildDuplicateAgentQuery({
            email: normalizedEmail,
            phone: normalizedPhone,
            ownerId
        }));

        if (duplicateAgent) {
            return res.status(409).json({
                success: false,
                message: getDuplicateAgentMessage(duplicateAgent, normalizedEmail)
            });
        }
        const hashedPassword = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

        const newAgent = await User.create({
            name: name.trim(),
            email: normalizedEmail,
            password: hashedPassword,
            note: note ? note.trim() : null,
            country_code: country_code,
            phone: normalizedPhone,
            team_id: (team_id && mongoose.Types.ObjectId.isValid(team_id)) ? team_id : null,
            shift_id: shift?._id || null,
            created_by: ownerId,
            role_id: role._id,
            is_phoneno_hide: is_phoneno_hide,
            status: status !== undefined ? status : true
        });

        const credentialsEmailSent = await sendAccountCredentialsEmail({
            name: newAgent.name,
            email: newAgent.email,
            password,
            role: 'agent',
            teamName: team.name || ''
        });
        const agentResponse = newAgent.toObject();
        delete agentResponse.password;

        return res.status(201).json({
            success: true,
            message: credentialsEmailSent
                ? 'AGENT created successfully and credentials email sent'
                : 'AGENT created successfully, but credentials email could not be sent',
            credentials_email_sent: credentialsEmailSent,
            data: agentResponse
        });
    } catch (error) {
        console.error('Error creating AGENT:', error);
        const response = duplicateKeyResponse(error, res);
        if (response) return response;
        return res.status(500).json({
            success: false,
            message: 'Failed to create AGENT',
            error: error.message
        });
    }
};

export const updateAgent = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, email, note, country_code, phone, team_id, shift_id, status, is_phoneno_hide, password } = req.body;

        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Valid AGENT ID is required'
            });
        }

        const role = await Role.findOne({
            name: 'agent'
        });

        if (!role) {
            return res.status(404).json({
                success: false,
                message: 'Role not found'
            });
        }

        const findQuery = {
            _id: id,
            role_id: role._id
        };

        if (req.user.role !== 'super_admin') {
            findQuery.created_by = req.user._id;
        }

        const existingAgent = await User.findOne(findQuery);

        if (!existingAgent) {
            return res.status(404).json({
                success: false,
                message: 'AGENT not found'
            });
        }

        const agentOwnerId = existingAgent.created_by || getOwnerId(req.user);
        let team = null;
        const teamWasProvided = Object.prototype.hasOwnProperty.call(req.body, 'team_id');
        if (teamWasProvided && String(team_id || '') !== String(existingAgent.team_id || '')) {
            if (!mongoose.Types.ObjectId.isValid(team_id)) return res.status(400).json({ success: false, message: 'Invalid team' });
            team = await Team.findOne({ _id: team_id, user_id: agentOwnerId, status: 'active', deleted_at: null });
            if (!team) return res.status(404).json({ success: false, message: 'Active team not found' });
        }
        let shift = null;
        const shiftWasProvided = Object.prototype.hasOwnProperty.call(req.body, 'shift_id');
        if (shiftWasProvided && shift_id) {
            if (!mongoose.Types.ObjectId.isValid(shift_id)) return res.status(400).json({ success: false, message: 'Invalid shift' });
            shift = await AgentShift.findOne({ _id: shift_id, user_id: agentOwnerId, deleted_at: null });
            if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });
        }

        const validation = validateAgentData({ name, email, note, country_code, phone, status, team_id, password }, true);
        if (!validation.isValid) {
            return res.status(400).json({
                success: false,
                message: validation.message
            });
        }

        const normalizedEmail = email?.trim().toLowerCase();
        const normalizedPhone = phone?.trim();
        const duplicateAgent = await User.findOne(buildDuplicateAgentQuery({
            email: normalizedEmail,
            phone: normalizedPhone,
            ownerId: existingAgent.created_by || req.user._id,
            excludeId: id
        }));

        if (duplicateAgent) {
            return res.status(409).json({
                success: false,
                message: getDuplicateAgentMessage(duplicateAgent, normalizedEmail)
            });
        }

        const previousPhonePrivacy = existingAgent.is_phoneno_hide === true;
        existingAgent.name = name.trim();
        existingAgent.email = normalizedEmail;
        existingAgent.note = note ? note.trim() : null;
        existingAgent.country_code = country_code;
        existingAgent.phone = normalizedPhone;
        existingAgent.is_phoneno_hide = is_phoneno_hide;
        if (teamWasProvided && team) existingAgent.team_id = team._id;
        if (shiftWasProvided) existingAgent.shift_id = shift?._id || null;
        existingAgent.created_by = existingAgent.created_by || req.user._id;
        existingAgent.role_id = role._id;

        if (password && password.trim() !== '') {
            existingAgent.password = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
        }

        if (status !== undefined) {
            existingAgent.status = status;
        }

        await existingAgent.save();
        if (typeof is_phoneno_hide === 'boolean' && previousPhonePrivacy !== is_phoneno_hide) {
            updateSocketPrivacy(req.app?.get?.('io'), existingAgent._id, is_phoneno_hide);
        }

        return res.status(200).json({
            success: true,
            message: 'AGENT updated successfully',
            data: existingAgent
        });
    } catch (error) {
        console.error('Error updating AGENT:', error);
        const response = duplicateKeyResponse(error, res);
        if (response) return response;
        return res.status(500).json({
            success: false,
            message: 'Failed to update AGENT',
            error: error.message
        });
    }
};

export const updateAgentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Valid AGENT ID is required'
            });
        }

        if (status === undefined || typeof status !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'Status must be a boolean value'
            });
        }

        const role = await Role.findOne({
            name: 'agent'
        });

        if (!role) {
            return res.status(404).json({
                success: false,
                message: 'Role not found'
            });
        }

        const findQuery = {
            _id: id,
            role_id: role._id
        };

        if (req.user.role !== 'super_admin') {
            findQuery.created_by = req.user._id;
        }

        const agent = await User.findOne(findQuery);

        if (!agent) {
            return res.status(404).json({
                success: false,
                message: 'AGENT not found'
            });
        }


        agent.status = status;
        await agent.save();

        return res.status(200).json({
            success: true,
            message: `AGENT ${status ? 'activated' : 'deactivated'} successfully`,
            data: {
                id: agent._id,
                status: agent.status
            }
        });
    } catch (error) {
        console.error('Error updating AGENT status:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to update AGENT status',
            error: error.message
        });
    }
};

export const updatePhonenoStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { is_phoneno_hide } = req.body;

        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Valid AGENT ID is required'
            });
        }

        if (is_phoneno_hide === undefined || typeof is_phoneno_hide !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'is_phoneno_hide must be a boolean value'
            });
        }


        const role = await Role.findOne({ name: 'agent' });
        const findQuery = {
            _id: id,
            role_id: role?._id
        };

        if (req.user.role !== 'super_admin') {
            findQuery.created_by = req.user._id;
        }

        const agent = await User.findOne(findQuery);

        if (!agent) {
            return res.status(404).json({
                success: false,
                message: 'AGENT not found'
            });
        }


        agent.is_phoneno_hide = is_phoneno_hide;
        await agent.save();

        // Apply the new policy to every currently connected session immediately.
        updateSocketPrivacy(req.app?.get?.('io'), agent._id, is_phoneno_hide);

        return res.status(200).json({
            success: true,
            message: `Phone ${is_phoneno_hide ? 'hide' : 'show'} successfully for agent`,
            data: {
                id: agent._id,
                is_phoneno_hide: agent.is_phoneno_hide
            }
        });
    } catch (error) {
        console.error('Error updating AGENT status:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to update AGENT phone no status',
            error: error.message
        });
    }
};

export const deleteAgent = async (req, res) => {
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

        const role = await Role.findOne({ name: 'agent' });
        const findQuery = {
            _id: { $in: validIds },
            role_id: role?._id
        };

        if (req.user.role !== 'super_admin') {
            findQuery.created_by = req.user._id;
        }

        const existingAgents = await User.find(findQuery);

        if (existingAgents.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'No AGENTs found with the provided IDs'
            });
        }

        const foundIds = existingAgents.map(agent => agent._id.toString());
        const notFoundIds = validIds.filter(id => !foundIds.includes(id.toString()));

        const deleteResult = await User.deleteMany({ _id: { $in: foundIds } });

        const response = {
            success: true,
            message: `${deleteResult.deletedCount} AGENT(s) deleted successfully`,
            data: {
                deletedCount: deleteResult.deletedCount,
                deletedIds: foundIds
            }
        };

        if (notFoundIds.length > 0) {
            response.data.notFoundIds = notFoundIds;
            response.message += `, ${notFoundIds.length} AGENT(s) not found`;
        }

        return res.status(200).json(response);
    } catch (error) {
        console.error('Error deleting AGENTs:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to delete AGENTs',
            error: error.message
        });
    }
};

export const getAgentById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Valid AGENT ID is required'
            });
        }

        const findQuery = {
            _id: id
        };

        if (req.user.role !== 'super_admin') {
            findQuery.created_by = req.user._id;
        }

        const agent = await User.findOne(findQuery).select(PRIVATE_USER_FIELDS).populate('team_id', 'name').populate('shift_id').lean();

        if (!agent) {
            return res.status(404).json({
                success: false,
                message: 'AGENT not found'
            });
        }

        return res.status(200).json({
            success: true,
            data: agent
        });
    } catch (error) {
        console.error('Error retrieving AGENT:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve AGENT',
            error: error.message
        });
    }
};

export const getAgentFunnels = async (req, res) => {
    try {
        const userId = req.user.owner_id;
        const funnels = await funnelService.getFunnelsByType(userId, 'agent');
        res.status(200).json({ success: true, data: funnels });
    } catch (error) {
        console.error("Error fetching agent funnels:", error);
        res.status(500).json({ success: false, error: error.message });
    }
};

export const getAgentKanbanStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.owner_id;
        const status = await funnelService.getItemStatus(id, userId);
        res.status(200).json({ success: true, data: status });
    } catch (error) {
        console.error("Error fetching agent kanban status:", error);
        res.status(500).json({ success: false, error: error.message });
    }
};

export const handleAgentKanbanAction = async (req, res) => {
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
        console.error("Error processing agent kanban action:", error);
        res.status(500).json({ success: false, error: error.message });
    }
};

export default {
    getAllAgents,
    createAgent,
    updateAgent,
    updateAgentStatus,
    deleteAgent,
    getAgentById,
    updatePhonenoStatus,
    getAgentFunnels,
    getAgentKanbanStatus,
    handleAgentKanbanAction
};
