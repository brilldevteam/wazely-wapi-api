import mongoose from 'mongoose';
import { AgentAssignmentEvent, ChatAssignment, ChatTransfer, Contact, Message, Team, User, Workspace } from '../models/index.js';
import { createCsv, createWorkbook, humanDuration } from '../utils/report-export.js';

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
export const displayLabel = (value) => {
  const text = String(value || '').replaceAll('_', ' ').toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
};
export const displayChannel = (value) => String(value || '').toLowerCase() === 'whatsapp' ? 'WhatsApp' : displayLabel(value);
export const displayStatus = (value) => displayLabel(value);
export const formatBusinessDateTime = (value, timeZone = 'Asia/Qatar') => new Intl.DateTimeFormat('en-GB', {
  timeZone, year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
}).format(new Date(value));

export const workspaceScope = async (ownerObjectId, workspaceId) => {
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) return { error: 'Invalid workspace filter' };
  const objectId = new mongoose.Types.ObjectId(workspaceId);
  const exists = await Workspace.exists({ _id: objectId, user_id: ownerObjectId, deleted_at: null });
  if (!exists) return { forbidden: true };
  const oldest = await Workspace.findOne({ user_id: ownerObjectId, deleted_at: null }).sort({ createdAt: 1, _id: 1 }).select('_id').lean();
  return { value: String(oldest?._id) === String(objectId) ? { $in: [objectId, null] } : objectId };
};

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
      const scope = await workspaceScope(ownerObjectId, workspace_id);
      if (scope.error) return res.status(400).json({ success: false, error: scope.error });
      if (scope.forbidden) return res.status(403).json({ success: false, error: 'Workspace access is required' });
      contactQuery.workspace_id = scope.value;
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
      const assignedContactIds = await AgentAssignmentEvent.find({
        user_id: ownerObjectId, agent_id: { $in: scopedAgentIds }, created_at: { $gte: range.start, $lte: range.end }
      }).distinct('contact_id');
      contactQuery._id = { $in: assignedContactIds };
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
      if (contact.chat_status !== 'resolved' && (!contact.phone_number || !assignedNumbers.has(String(contact.phone_number)))) unassigned += 1;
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

const average = (values) => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;

export const getResponseTimeReport = async (req, res) => {
  try {
    const ownerId = req.user.owner_id;
    const { start_date, end_date, channel, agent_id, team_id, workspace_id } = req.query;
    const range = parseRange(start_date, end_date);
    if (!range) return res.status(400).json({ success: false, error: 'Choose a valid date range of 366 days or less' });
    if (channel && !CHANNELS.includes(channel)) return res.status(400).json({ success: false, error: 'Invalid channel filter' });

    const ownerObjectId = new mongoose.Types.ObjectId(ownerId);
    const contactQuery = { created_by: ownerObjectId, deleted_at: null };
    if (workspace_id) {
      const scope = await workspaceScope(ownerObjectId, workspace_id);
      if (scope.error) return res.status(400).json({ success: false, error: scope.error });
      if (scope.forbidden) return res.status(403).json({ success: false, error: 'Workspace access is required' });
      contactQuery.workspace_id = scope.value;
    }
    if (channel && channel !== 'ads') contactQuery.source = channel === 'whatsapp' ? { $in: ['whatsapp', 'baileys'] } : channel;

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
      const agentIds = await User.find(agentQuery).distinct('_id');
      const assignedContactIds = await AgentAssignmentEvent.find({
        user_id: ownerObjectId, agent_id: { $in: agentIds }, created_at: { $gte: range.start, $lte: range.end }
      }).distinct('contact_id');
      contactQuery._id = { $in: assignedContactIds };
    }

    const contacts = await Contact.find(contactQuery).select('_id name phone_number source chat_status resolved_at').lean();
    const contactIds = contacts.map((contact) => contact._id);
    if (!contactIds.length) return res.json({ success: true, data: emptyResponseTimeReport(range) });
    const reportActorIds = [ownerObjectId, ...await User.find({ created_by: ownerObjectId, deleted_at: null }).distinct('_id')];

    const [messages, legacyResolutionEvents] = await Promise.all([
      Message.find({
        user_id: ownerObjectId,
        contact_id: { $in: contactIds },
        deleted_at: null,
        message_type: { $nin: ['reaction', 'system_messages'] },
        created_at: { $gte: range.start, $lte: range.end }
      }).select('contact_id direction created_at metadata.referral.source_type').sort({ contact_id: 1, created_at: 1 }).lean(),
      Message.find({
        user_id: { $in: reportActorIds },
        contact_id: { $in: contactIds },
        message_type: 'system_messages',
        content: /^Chat marked as (resolved|open) by /,
        created_at: { $gte: range.start, $lte: range.end }
      }).select('contact_id content created_at').sort({ created_at: -1 }).lean()
    ]);

    const byContact = new Map();
    messages.forEach((message) => {
      const key = String(message.contact_id);
      if (!byContact.has(key)) byContact.set(key, []);
      byContact.get(key).push(message);
    });
    const legacyResolvedAt = new Map();
    legacyResolutionEvents.forEach((event) => {
      const key = String(event.contact_id);
      if (!legacyResolvedAt.has(key)) legacyResolvedAt.set(key, event.content.startsWith('Chat marked as resolved by ') ? event.created_at : null);
    });

    const rows = [];
    contacts.forEach((contact) => {
      const all = byContact.get(String(contact._id)) || [];
      const firstInboundIndex = all.findIndex((message) => message.direction === 'inbound' && message.created_at >= range.start && message.created_at <= range.end);
      if (firstInboundIndex < 0) return;
      const scoped = all.slice(firstInboundIndex);
      const fromAd = scoped.some((message) => message.metadata?.referral?.source_type === 'ad');
      if (channel === 'ads' && !fromAd) return;
      if (channel === 'whatsapp' && fromAd) return;

      const firstInbound = scoped[0];
      const firstOutbound = scoped.find((message) => message.direction === 'outbound');
      const responseTimes = [];
      let nextOutboundAt = null;
      for (let index = scoped.length - 1; index >= 0; index -= 1) {
        const message = scoped[index];
        if (message.direction === 'outbound') nextOutboundAt = message.created_at;
        if (message.direction === 'inbound' && nextOutboundAt) responseTimes.push(nextOutboundAt.getTime() - message.created_at.getTime());
      }
      const resolvedAt = contact.chat_status === 'resolved' ? (contact.resolved_at || legacyResolvedAt.get(String(contact._id)) || null) : null;
      const validResolvedAt = resolvedAt && resolvedAt >= firstInbound.created_at ? resolvedAt : null;
      rows.push({
        contact: { id: String(contact._id), name: contact.name, phone_number: contact.phone_number || null },
        channel: fromAd ? 'ads' : normalizeChannel(contact.source),
        status: contact.chat_status === 'resolved' ? 'closed' : 'open',
        started_at: firstInbound.created_at,
        first_response_ms: firstOutbound ? firstOutbound.created_at.getTime() - firstInbound.created_at.getTime() : null,
        average_response_ms: average(responseTimes),
        resolution_ms: validResolvedAt ? validResolvedAt.getTime() - firstInbound.created_at.getTime() : null,
        answered: Boolean(firstOutbound)
      });
    });

    const firstResponses = rows.map((row) => row.first_response_ms).filter((value) => value !== null);
    const averageResponses = rows.map((row) => row.average_response_ms).filter((value) => value !== null);
    const resolutions = rows.map((row) => row.resolution_ms).filter((value) => value !== null);
    return res.json({
      success: true,
      data: {
        range: { start: range.start, end: range.end },
        summary: {
          conversations: rows.length,
          answered: rows.filter((row) => row.answered).length,
          unanswered: rows.filter((row) => !row.answered).length,
          average_first_response_ms: average(firstResponses),
          average_response_ms: average(averageResponses),
          average_resolution_ms: average(resolutions)
        },
        conversations: rows.sort((a, b) => b.started_at - a.started_at)
      }
    });
  } catch (error) {
    console.error('Response-time report failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to load response-time report' });
  }
};

export const getAgentPerformanceReport = async (req, res) => {
  try {
    const ownerObjectId = new mongoose.Types.ObjectId(req.user.owner_id);
    const { start_date, end_date, channel, agent_id, team_id, workspace_id } = req.query;
    const range = parseRange(start_date, end_date);
    if (!range) return res.status(400).json({ success: false, error: 'Choose a valid date range of 366 days or less' });
    if (channel && !CHANNELS.includes(channel)) return res.status(400).json({ success: false, error: 'Invalid channel filter' });
    if (agent_id && !mongoose.Types.ObjectId.isValid(agent_id)) return res.status(400).json({ success: false, error: 'Invalid agent filter' });
    if (team_id && !mongoose.Types.ObjectId.isValid(team_id)) return res.status(400).json({ success: false, error: 'Invalid team filter' });
    if (workspace_id && !mongoose.Types.ObjectId.isValid(workspace_id)) return res.status(400).json({ success: false, error: 'Invalid workspace filter' });

    const agentQuery = { created_by: ownerObjectId, deleted_at: null };
    if (agent_id) agentQuery._id = agent_id;
    if (team_id) agentQuery.team_id = team_id;
    const agents = await User.find(agentQuery).select('_id name email team_id status').sort({ name: 1 }).lean();
    if (!agents.length) return res.json({ success: true, data: emptyAgentPerformanceReport(range) });
    const agentIds = agents.map((agent) => agent._id);

    const contactQuery = { created_by: ownerObjectId, deleted_at: null };
    if (workspace_id) {
      const scope = await workspaceScope(ownerObjectId, workspace_id);
      if (scope.forbidden) return res.status(403).json({ success: false, error: 'Workspace access is required' });
      contactQuery.workspace_id = scope.value;
    }
    if (channel && channel !== 'ads') contactQuery.source = channel === 'whatsapp' ? { $in: ['whatsapp', 'baileys'] } : channel;
    const contacts = await Contact.find(contactQuery).select('_id phone_number source').lean();
    const contactIds = contacts.map((contact) => contact._id);
    if (!contactIds.length) return res.json({ success: true, data: emptyAgentPerformanceReport(range, agents) });

    const messages = await Message.find({
      user_id: ownerObjectId,
      contact_id: { $in: contactIds },
      deleted_at: null,
      message_type: { $nin: ['reaction', 'system_messages'] },
      created_at: { $gte: range.start, $lte: range.end }
    }).select('contact_id direction created_at sent_by sender_id metadata.referral.source_type').sort({ contact_id: 1, created_at: 1 }).lean();

    const adContactIds = new Set(messages.filter((message) => message.metadata?.referral?.source_type === 'ad').map((message) => String(message.contact_id)));
    const scopedContactIds = new Set(contacts
      .filter((contact) => channel !== 'ads' || adContactIds.has(String(contact._id)))
      .filter((contact) => channel !== 'whatsapp' || !adContactIds.has(String(contact._id)))
      .map((contact) => String(contact._id)));
    const scopedIds = [...scopedContactIds].map((id) => new mongoose.Types.ObjectId(id));
    if (!scopedIds.length) return res.json({ success: true, data: emptyAgentPerformanceReport(range, agents) });

    const [assignmentEvents, transfers, closures, teams] = await Promise.all([
      AgentAssignmentEvent.find({ user_id: ownerObjectId, contact_id: { $in: scopedIds }, agent_id: { $in: agentIds }, created_at: { $gte: range.start, $lte: range.end } }).lean(),
      ChatTransfer.find({ user_id: ownerObjectId, contact_id: { $in: scopedIds }, created_at: { $gte: range.start, $lte: range.end }, $or: [{ from_agent_id: { $in: agentIds } }, { to_agent_id: { $in: agentIds } }] }).lean(),
      Message.find({ contact_id: { $in: scopedIds }, user_id: { $in: agentIds }, message_type: 'system_messages', content: /^Chat marked as resolved by /, created_at: { $gte: range.start, $lte: range.end } }).select('contact_id user_id created_at').lean(),
      Team.find({ user_id: ownerObjectId, deleted_at: null }).select('_id name').lean()
    ]);

    const metrics = new Map(agents.map((agent) => [String(agent._id), {
      agent: { id: String(agent._id), name: agent.name, email: agent.email, active: agent.status !== false, team_id: agent.team_id ? String(agent.team_id) : null },
      assignedContacts: new Set(), closedContacts: new Set(), transferInContacts: new Set(), transferOutContacts: new Set(), firstResponses: [], responses: []
    }]));
    assignmentEvents.forEach((event) => metrics.get(String(event.agent_id))?.assignedContacts.add(String(event.contact_id)));
    closures.forEach((event) => metrics.get(String(event.user_id))?.closedContacts.add(String(event.contact_id)));
    transfers.forEach((transfer) => {
      metrics.get(String(transfer.from_agent_id))?.transferOutContacts.add(String(transfer.contact_id));
      metrics.get(String(transfer.to_agent_id))?.transferInContacts.add(String(transfer.contact_id));
    });

    const byContact = new Map();
    messages.forEach((message) => {
      const key = String(message.contact_id);
      if (!scopedContactIds.has(key)) return;
      if (!byContact.has(key)) byContact.set(key, []);
      byContact.get(key).push(message);
    });
    byContact.forEach((conversation) => {
      const firstInboundIndex = conversation.findIndex((message) => message.direction === 'inbound' && message.created_at >= range.start && message.created_at <= range.end);
      if (firstInboundIndex < 0) return;
      const scoped = conversation.slice(firstInboundIndex).filter((message) => message.created_at <= range.end);
      const firstInbound = scoped[0];
      const actorId = (message) => metrics.has(String(message.sent_by)) ? String(message.sent_by) : (metrics.has(String(message.sender_id)) ? String(message.sender_id) : null);
      const firstReply = scoped.find((message) => message.direction === 'outbound' && actorId(message));
      if (firstReply) metrics.get(actorId(firstReply)).firstResponses.push(firstReply.created_at - firstInbound.created_at);
      let nextReply = null;
      for (let index = scoped.length - 1; index >= 0; index -= 1) {
        const message = scoped[index];
        if (message.direction === 'outbound' && actorId(message)) nextReply = message;
        if (message.direction === 'inbound' && nextReply) metrics.get(actorId(nextReply)).responses.push(nextReply.created_at - message.created_at);
      }
    });

    const teamNames = new Map(teams.map((team) => [String(team._id), team.name]));
    const rows = [...metrics.values()].map((item) => ({
      agent: { ...item.agent, team_name: item.agent.team_id ? teamNames.get(item.agent.team_id) || null : null },
      conversations_assigned: item.assignedContacts.size,
      conversations_closed: item.closedContacts.size,
      average_first_response_ms: average(item.firstResponses),
      average_response_ms: average(item.responses),
      transfers_in: item.transferInContacts.size,
      transfers_out: item.transferOutContacts.size,
      transfers_total: new Set([...item.transferInContacts, ...item.transferOutContacts]).size
    }));
    const allFirstResponses = [...metrics.values()].flatMap((item) => item.firstResponses);
    const allResponses = [...metrics.values()].flatMap((item) => item.responses);
    return res.json({
      success: true,
      data: {
        range: { start: range.start, end: range.end },
        summary: {
          agents: rows.length,
          conversations_assigned: rows.reduce((sum, row) => sum + row.conversations_assigned, 0),
          conversations_closed: rows.reduce((sum, row) => sum + row.conversations_closed, 0),
          transfers: transfers.length,
          average_first_response_ms: average(allFirstResponses),
          average_response_ms: average(allResponses)
        },
        agents: rows
      }
    });
  } catch (error) {
    console.error('Agent-performance report failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to load agent-performance report' });
  }
};

export const getSupervisorLiveView = async (req, res) => {
  try {
    const ownerObjectId = new mongoose.Types.ObjectId(req.user.owner_id);
    const roleName = req.user.role_id?.name || req.user.role;
    const isAgent = roleName === 'agent';
    let hideCustomerPhone = false;
    if (isAgent) {
      const requestingAgent = mongoose.Types.ObjectId.isValid(req.user.id || req.user._id)
        ? await User.findOne({
          _id: req.user.id || req.user._id,
          created_by: ownerObjectId,
          deleted_at: null
        }).select('is_phoneno_hide').lean()
        : null;
      // Fail closed if an authenticated agent can no longer be resolved.
      hideCustomerPhone = requestingAgent?.is_phoneno_hide ?? true;
    }
    const { channel, agent_id, team_id, workspace_id, status, assignment, unanswered, search } = req.query;
    if (channel && !CHANNELS.includes(channel)) return res.status(400).json({ success: false, error: 'Invalid channel filter' });
    if (agent_id && !mongoose.Types.ObjectId.isValid(agent_id)) return res.status(400).json({ success: false, error: 'Invalid agent filter' });
    if (team_id && !mongoose.Types.ObjectId.isValid(team_id)) return res.status(400).json({ success: false, error: 'Invalid team filter' });
    if (workspace_id && !mongoose.Types.ObjectId.isValid(workspace_id)) return res.status(400).json({ success: false, error: 'Invalid workspace filter' });
    if (status && !['open', 'resolved'].includes(status)) return res.status(400).json({ success: false, error: 'Invalid status filter' });
    if (assignment && !['assigned', 'unassigned'].includes(assignment)) return res.status(400).json({ success: false, error: 'Invalid assignment filter' });
    if (req.query.days !== undefined && !/^\d+$/.test(String(req.query.days))) return res.status(400).json({ success: false, error: 'Days must be between 1 and 30' });
    const days = req.query.days === undefined ? 7 : Number(req.query.days);
    if (!Number.isInteger(days) || days < 1 || days > 30) return res.status(400).json({ success: false, error: 'Days must be between 1 and 30' });
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 30));
    const contactQuery = { created_by: ownerObjectId, deleted_at: null };
    if (workspace_id) {
      const scope = await workspaceScope(ownerObjectId, workspace_id);
      if (scope.forbidden) return res.status(403).json({ success: false, error: 'Workspace access is required' });
      contactQuery.workspace_id = scope.value;
    }
    if (status) contactQuery.chat_status = status;
    if (channel && channel !== 'ads') contactQuery.source = channel === 'whatsapp' ? { $in: ['whatsapp', 'baileys'] } : channel;
    if (search !== undefined && typeof search !== 'string') {
      return res.status(400).json({ success: false, error: 'Invalid search filter' });
    }
    if (search?.trim()) {
      const trimmedSearch = String(search).trim();
      if (trimmedSearch.length > 100) return res.status(400).json({ success: false, error: 'Search must be 100 characters or less' });
      const escapedSearch = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      contactQuery.$or = hideCustomerPhone
        ? [{ name: { $regex: escapedSearch, $options: 'i' } }]
        : [{ name: { $regex: escapedSearch, $options: 'i' } }, { phone_number: { $regex: escapedSearch, $options: 'i' } }];
    }

    const [contacts, agents, teams] = await Promise.all([
      Contact.find(contactQuery).select('_id name phone_number telegram_chat_id facebook_page_scoped_id instagram_scoped_id twitter_user_id source chat_status workspace_id').lean(),
      User.find({ created_by: ownerObjectId, deleted_at: null }).select('_id name email team_id status').lean(),
      Team.find({ user_id: ownerObjectId, deleted_at: null }).select('_id name').lean()
    ]);
    if (!contacts.length) return res.json({ success: true, data: emptySupervisorView(page, limit, hideCustomerPhone) });
    const contactIds = contacts.map((contact) => contact._id);
    const agentIds = agents.map((agent) => agent._id);
    const [messageRows, assignments] = await Promise.all([
      Message.aggregate([
        { $match: { user_id: ownerObjectId, contact_id: { $in: contactIds }, deleted_at: null, message_type: { $nin: ['reaction', 'system_messages'] }, created_at: { $gte: since } } },
        { $sort: { created_at: 1 } },
        { $group: {
          _id: '$contact_id',
          last_message: { $last: { id: '$_id', content: '$content', direction: '$direction', message_type: '$message_type', created_at: '$created_at' } },
          unread_count: { $sum: { $cond: [{ $and: [{ $eq: ['$direction', 'inbound'] }, { $or: [{ $eq: ['$is_seen', false] }, { $eq: ['$read_status', 'unread'] }] }] }, 1, 0] } },
          from_ad: { $max: { $cond: [{ $eq: ['$metadata.referral.source_type', 'ad'] }, 1, 0] } }
        } }
      ]),
      ChatAssignment.find({ agent_id: { $in: agentIds }, $or: [{ status: 'assigned' }, { status: { $exists: false } }] }).select('sender_number receiver_number agent_id whatsapp_phone_number_id is_solved updated_at').sort({ updated_at: -1 }).lean()
    ]);

    const messagesByContact = new Map(messageRows.map((row) => [String(row._id), row]));
    const agentById = new Map(agents.map((agent) => [String(agent._id), agent]));
    const teamById = new Map(teams.map((team) => [String(team._id), team]));
    const assignmentByIdentifier = new Map();
    assignments.forEach((item) => {
      [item.sender_number, item.receiver_number].filter(Boolean).forEach((identifier) => {
        if (!assignmentByIdentifier.has(String(identifier))) assignmentByIdentifier.set(String(identifier), item);
      });
    });

    let rows = contacts.map((contact) => {
      const message = messagesByContact.get(String(contact._id));
      if (!message) return null;
      const identifier = contact.phone_number || contact.telegram_chat_id || contact.facebook_page_scoped_id || contact.instagram_scoped_id || contact.twitter_user_id;
      const assigned = identifier ? assignmentByIdentifier.get(String(identifier)) : null;
      const agent = assigned ? agentById.get(String(assigned.agent_id)) : null;
      const team = agent?.team_id ? teamById.get(String(agent.team_id)) : null;
      const fromAd = message.from_ad === 1;
      return {
        contact: {
          id: String(contact._id),
          name: hideCustomerPhone ? 'Customer' : contact.name,
          phone_number: hideCustomerPhone ? null : (contact.phone_number || null)
        },
        channel: displayChannel(fromAd ? 'ads' : normalizeChannel(contact.source)),
        status: contact.chat_status === 'resolved' ? 'resolved' : 'open',
        assignment: agent ? { status: 'assigned', agent: { id: String(agent._id), name: agent.name, email: agent.email }, team: team ? { id: String(team._id), name: team.name } : null } : { status: 'unassigned', agent: null, team: null },
        whatsapp_phone_number_id: assigned?.whatsapp_phone_number_id ? String(assigned.whatsapp_phone_number_id) : null,
        last_message: message.last_message ? { ...message.last_message, id: String(message.last_message.id) } : null,
        unread_count: message.unread_count || 0,
        unanswered: message.last_message?.direction === 'inbound'
      };
    }).filter(Boolean);
    if (channel) rows = rows.filter((row) => row.channel.toLowerCase() === channel);
    if (agent_id) rows = rows.filter((row) => row.assignment.agent?.id === String(agent_id));
    if (team_id) rows = rows.filter((row) => row.assignment.team?.id === String(team_id));
    if (assignment) rows = rows.filter((row) => row.assignment.status === assignment);
    if (unanswered === 'true') rows = rows.filter((row) => row.unanswered);
    rows.sort((a, b) => new Date(b.last_message.created_at) - new Date(a.last_message.created_at));
    const summary = {
      conversations: rows.length,
      open: rows.filter((row) => row.status === 'open').length,
      unassigned: rows.filter((row) => row.assignment.status === 'unassigned').length,
      unanswered: rows.filter((row) => row.unanswered).length
    };
    const start = (page - 1) * limit;
    return res.json({
      success: true,
      data: {
        summary,
        conversations: rows.slice(start, start + limit),
        pagination: { total: rows.length, page, limit, has_more: start + limit < rows.length },
        customer_phone_hidden: hideCustomerPhone,
        updated_at: new Date()
      }
    });
  } catch (error) {
    console.error('Supervisor live view failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to load supervisor live view' });
  }
};

const captureReport = (handler, req) => new Promise((resolve, reject) => {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) {
      if (this.statusCode >= 400 || !payload?.success) {
        const error = new Error(payload?.error || 'Report could not be generated');
        error.statusCode = this.statusCode;
        reject(error);
      } else resolve(payload.data);
      return this;
    }
  };
  Promise.resolve(handler(req, response)).catch(reject);
});

const reportDefinitions = {
  conversations: {
    handler: getConversationReport,
    title: 'Conversation report',
    columns: [
      { key: 'metric', header: 'Metric', width: 32 },
      { key: 'value', header: 'Value', width: 22 }
    ],
    rows: (data) => [
      ['Total conversations', data.totals.conversations], ['New conversations', data.status.new],
      ['Open conversations', data.status.open], ['Closed conversations', data.status.closed],
      ['Unanswered conversations', data.totals.unanswered], ['Unassigned conversations', data.totals.unassigned],
      ['Incoming messages', data.messages.incoming], ['Outgoing messages', data.messages.outgoing],
      ...data.channels.map((item) => [`${displayChannel(item.channel)} conversations`, item.count])
    ].map(([metric, value]) => ({ metric, value })),
    summary: (data) => [['Conversations', data.totals.conversations], ['Messages', data.messages.total]]
  },
  'response-times': {
    handler: getResponseTimeReport,
    title: 'Response time report',
    columns: [
      { key: 'customer', header: 'Customer', width: 28 }, { key: 'phone', header: 'Phone number', width: 20 },
      { key: 'channel', header: 'Channel' }, { key: 'started', header: 'Started at', width: 24 },
      { key: 'first_response', header: 'First response' }, { key: 'average_response', header: 'Average response' },
      { key: 'resolution', header: 'Resolution time' }, { key: 'status', header: 'Status' }
    ],
    rows: (data) => data.conversations.map((row) => ({ customer: row.contact.name, phone: row.contact.phone_number ? String(row.contact.phone_number) : '',
      channel: displayChannel(row.channel), started: formatBusinessDateTime(row.started_at), first_response: row.answered ? humanDuration(row.first_response_ms) : 'Unanswered',
      average_response: humanDuration(row.average_response_ms), resolution: humanDuration(row.resolution_ms), status: displayStatus(row.status) })),
    summary: (data) => [['Conversations', data.summary.conversations], ['Answered', data.summary.answered], ['Unanswered', data.summary.unanswered],
      ['Average first response', humanDuration(data.summary.average_first_response_ms)], ['Average response', humanDuration(data.summary.average_response_ms)],
      ['Average resolution', humanDuration(data.summary.average_resolution_ms)]]
  },
  'agent-performance': {
    handler: getAgentPerformanceReport,
    title: 'Agent performance report',
    columns: [
      { key: 'agent', header: 'Agent', width: 26 }, { key: 'email', header: 'Email', width: 30 }, { key: 'team', header: 'Team', width: 24 },
      { key: 'assigned', header: 'Assigned' }, { key: 'closed', header: 'Closed' }, { key: 'first_response', header: 'First response' },
      { key: 'average_response', header: 'Average response' }, { key: 'transfers_in', header: 'Transfers in' },
      { key: 'transfers_out', header: 'Transfers out' }, { key: 'transfers_total', header: 'Total transferred' }
    ],
    rows: (data) => data.agents.map((row) => ({ agent: row.agent.name, email: row.agent.email, team: row.agent.team_name || 'No team',
      assigned: row.conversations_assigned, closed: row.conversations_closed, first_response: humanDuration(row.average_first_response_ms),
      average_response: humanDuration(row.average_response_ms), transfers_in: row.transfers_in, transfers_out: row.transfers_out, transfers_total: row.transfers_total })),
    summary: (data) => [['Agents', data.summary.agents], ['Assigned conversations', data.summary.conversations_assigned],
      ['Closed conversations', data.summary.conversations_closed], ['Transfers', data.summary.transfers]]
  }
};

export const exportReport = async (req, res) => {
  try {
    const definition = reportDefinitions[req.params.report];
    const format = String(req.query.format || '').toLowerCase();
    if (!definition) return res.status(404).json({ success: false, error: 'Report not found' });
    if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ success: false, error: 'Choose CSV or XLSX format' });
    const data = await captureReport(definition.handler, req);
    const rows = definition.rows(data);
    if (rows.length > 10000) return res.status(413).json({ success: false, error: 'This export is too large. Choose a shorter date range or more filters.' });
    const filterNames = {};
    if (req.query.agent_id && mongoose.Types.ObjectId.isValid(req.query.agent_id)) {
      const agent = await User.findOne({ _id: req.query.agent_id, created_by: req.user.owner_id, deleted_at: null }).select('name').lean();
      if (agent) filterNames.agent_id = agent.name;
    }
    if (req.query.team_id && mongoose.Types.ObjectId.isValid(req.query.team_id)) {
      const team = await Team.findOne({ _id: req.query.team_id, user_id: req.user.owner_id, deleted_at: null }).select('name').lean();
      if (team) filterNames.team_id = team.name;
    }
    if (req.query.workspace_id && mongoose.Types.ObjectId.isValid(req.query.workspace_id)) {
      const workspace = await Workspace.findOne({ _id: req.query.workspace_id, user_id: req.user.owner_id, deleted_at: null }).select('name').lean();
      if (workspace) filterNames.workspace_id = workspace.name;
    }
    const filterLabels = { start_date: 'Start date', end_date: 'End date', channel: 'Channel', agent_id: 'Agent', team_id: 'Team', workspace_id: 'Workspace' };
    const filterRows = Object.entries(req.query).filter(([key, value]) => key !== 'format' && value).map(([key, value]) => [filterLabels[key] || displayLabel(key), filterNames[key] || (key === 'channel' ? displayChannel(value) : String(value))]);
    const date = new Date().toISOString().slice(0, 10);
    const filename = `wazely-${req.params.report}-${date}.${format}`;
    const buffer = format === 'csv'
      ? createCsv(definition.columns, rows)
      : await createWorkbook({ title: definition.title, columns: definition.columns, rows, summary: definition.summary(data), filters: filterRows });
    res.setHeader('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (error) {
    console.error('Report export failed:', error);
    return res.status(error.statusCode || 500).json({ success: false, error: error.statusCode ? error.message : 'Failed to export report' });
  }
};

const emptySupervisorView = (page, limit, hideCustomerPhone = false) => ({
  summary: { conversations: 0, open: 0, unassigned: 0, unanswered: 0 },
  conversations: [],
  pagination: { total: 0, page, limit, has_more: false },
  customer_phone_hidden: hideCustomerPhone,
  updated_at: new Date()
});

const emptyAgentPerformanceReport = (range, agents = []) => ({
  range: { start: range.start, end: range.end },
  summary: { agents: agents.length, conversations_assigned: 0, conversations_closed: 0, transfers: 0, average_first_response_ms: null, average_response_ms: null },
  agents: agents.map((agent) => ({ agent: { id: String(agent._id), name: agent.name, email: agent.email, active: agent.status !== false, team_id: agent.team_id ? String(agent.team_id) : null, team_name: null }, conversations_assigned: 0, conversations_closed: 0, average_first_response_ms: null, average_response_ms: null, transfers_in: 0, transfers_out: 0, transfers_total: 0 }))
});

const emptyResponseTimeReport = (range) => ({
  range: { start: range.start, end: range.end },
  summary: { conversations: 0, answered: 0, unanswered: 0, average_first_response_ms: null, average_response_ms: null, average_resolution_ms: null },
  conversations: []
});

const emptyReport = (range) => ({
  range: { start: range.start, end: range.end },
  totals: { conversations: 0, unanswered: 0, unassigned: 0 },
  status: { new: 0, open: 0, closed: 0 },
  messages: { incoming: 0, outgoing: 0, total: 0 },
  channels: CHANNELS.map((channel) => ({ channel, count: 0 }))
});
