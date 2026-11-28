import mongoose from 'mongoose';
import { ChatAssignment, Contact, Message, User } from '../models/index.js';

const CHANNELS = ['whatsapp', 'instagram', 'facebook', 'ads', 'telegram', 'twitter'];

const parseRange = (startDate, endDate) => {
  const end = endDate ? new Date(endDate) : new Date();
  const start = startDate ? new Date(startDate) : new Date(end.getTime() - (29 * 24 * 60 * 60 * 1000));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return null;
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  if (end.getTime() - start.getTime() > 366 * 24 * 60 * 60 * 1000) return null;
  return { start, end };
};

const normalizeChannel = (source) => source === 'baileys' ? 'whatsapp' : (source || 'whatsapp');

export const getConversationReport = async (req, res) => {
  try {
    const ownerId = req.user.owner_id;
    const { start_date, end_date, channel, agent_id, team_id, workspace_id } = req.query;
    const range = parseRange(start_date, end_date);
    if (!range) return res.status(400).json({ success: false, error: 'Choose a valid date range of 366 days or less' });
    if (channel && !CHANNELS.includes(channel)) {
      return res.status(400).json({ success: false, error: 'Invalid channel filter' });
    }

    const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
    const contactQuery = { created_by: ownerObjectId, deleted_at: null };
    if (workspace_id) {
      if (!mongoose.Types.ObjectId.isValid(workspace_id)) {
        return res.status(400).json({ success: false, error: 'Invalid workspace filter' });
      }
      contactQuery.workspace_id = new mongoose.Types.ObjectId(workspace_id);
    }
    if (channel && channel !== 'ads') contactQuery.source = channel === 'whatsapp' ? { $in: ['whatsapp', 'baileys'] } : channel;

    let scopedAgentIds = null;
    if (agent_id || team_id) {
      const agentQuery = { created_by: ownerObjectId, deleted_at: null };
      if (agent_id) {
        if (!mongoose.Types.ObjectId.isValid(agent_id)) return res.status(400).json({ success: false, error: 'Invalid agent filter' });
        agentQuery._id = agent_id;
      }
      if (team_id) {
        if (!mongoose.Types.ObjectId.isValid(team_id)) return res.status(400).json({ success: false, error: 'Invalid team filter' });
        agentQuery.team_id = team_id;
      }
      scopedAgentIds = (await User.find(agentQuery).select('_id').lean()).map((agent) => agent._id);
      if (!scopedAgentIds.length) {
        return res.json({ success: true, data: emptyReport(range) });
      }
      const assignments = await ChatAssignment.find({
        agent_id: { $in: scopedAgentIds },
        is_solved: { $ne: true },
        $or: [{ status: 'assigned' }, { status: { $exists: false } }]
      }).select('sender_number receiver_number').lean();
      const numbers = [...new Set(assignments.flatMap((item) => [item.sender_number, item.receiver_number]).filter(Boolean))];
      contactQuery.phone_number = { $in: numbers };
    }

    const contacts = await Contact.find(contactQuery)
      .select('_id phone_number source chat_status created_at')
      .lean();
    const contactIds = contacts.map((contact) => contact._id);
    if (!contactIds.length) return res.json({ success: true, data: emptyReport(range) });

    const periodMatch = {
      user_id: ownerObjectId,
      contact_id: { $in: contactIds },
      deleted_at: null,
      message_type: { $nin: ['reaction', 'system_messages'] },
      created_at: { $gte: range.start, $lte: range.end }
    };

    let [conversationRows, firstMessageRows, activeAssignments] = await Promise.all([
      Message.aggregate([
        { $match: periodMatch },
        { $sort: { created_at: 1 } },
        { $group: {
          _id: '$contact_id',
          incoming: { $sum: { $cond: [{ $eq: ['$direction', 'inbound'] }, 1, 0] } },
          outgoing: { $sum: { $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0] } },
          last_direction: { $last: '$direction' },
          from_ad: { $max: { $cond: [{ $eq: ['$metadata.referral.source_type', 'ad'] }, 1, 0] } }
        } }
      ]),
      Message.aggregate([
        { $match: { user_id: ownerObjectId, contact_id: { $in: contactIds }, deleted_at: null, message_type: { $nin: ['reaction', 'system_messages'] } } },
        { $group: { _id: '$contact_id', first_at: { $min: '$created_at' } } }
      ]),
      ChatAssignment.find({
        agent_id: { $in: await User.find({ created_by: ownerObjectId, deleted_at: null }).distinct('_id') },
        is_solved: { $ne: true },
        $or: [{ status: 'assigned' }, { status: { $exists: false } }]
      }).select('sender_number receiver_number').lean()
    ]);

    if (channel === 'ads') conversationRows = conversationRows.filter((row) => row.from_ad === 1);
    if (channel === 'whatsapp') conversationRows = conversationRows.filter((row) => row.from_ad !== 1);

    const contactById = new Map(contacts.map((contact) => [String(contact._id), contact]));
    const activeContactIds = new Set(conversationRows.map((row) => String(row._id)));
    const assignedNumbers = new Set(activeAssignments.flatMap((item) => [item.sender_number, item.receiver_number]).filter(Boolean).map(String));
    const status = { new: 0, open: 0, closed: 0 };
    const messages = { incoming: 0, outgoing: 0 };
    const channels = Object.fromEntries(CHANNELS.map((item) => [item, 0]));
    let unanswered = 0;
    let unassigned = 0;

    conversationRows.forEach((row) => {
      const contact = contactById.get(String(row._id));
      if (!contact) return;
      messages.incoming += row.incoming;
      messages.outgoing += row.outgoing;
      if (contact.chat_status === 'resolved') status.closed += 1;
      else status.open += 1;
      channels[row.from_ad === 1 ? 'ads' : normalizeChannel(contact.source)] += 1;
      if (row.incoming > 0 && row.last_direction === 'inbound') unanswered += 1;
      if (!contact.phone_number || !assignedNumbers.has(String(contact.phone_number))) unassigned += 1;
    });

    firstMessageRows.forEach((row) => {
      if (activeContactIds.has(String(row._id)) && row.first_at >= range.start && row.first_at <= range.end) status.new += 1;
    });

    return res.json({
      success: true,
      data: {
        range: { start: range.start, end: range.end },
        totals: { conversations: conversationRows.length, unanswered, unassigned },
        status,
        messages: { ...messages, total: messages.incoming + messages.outgoing },
        channels: Object.entries(channels).map(([name, count]) => ({ channel: name, count }))
      }
    });
  } catch (error) {
    console.error('Conversation report failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to load conversation report' });
  }
};

const emptyReport = (range) => ({
  range: { start: range.start, end: range.end },
  totals: { conversations: 0, unanswered: 0, unassigned: 0 },
  status: { new: 0, open: 0, closed: 0 },
  messages: { incoming: 0, outgoing: 0, total: 0 },
  channels: CHANNELS.map((channel) => ({ channel, count: 0 }))
});
