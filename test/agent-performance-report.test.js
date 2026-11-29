import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { AgentAssignmentEvent, ChatTransfer, Contact, Message, User } from '../models/index.js';
import { getAgentPerformanceReport } from '../controllers/conversation-report.controller.js';

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('agent-performance report attributes assignments, replies, closures and transfers to the acting agents', async () => {
  const databaseName = `wapi_agent_performance_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Performance owner', email: 'performance-owner@test.local' });
    const otherOwner = await User.create({ name: 'Other owner', email: 'other-performance-owner@test.local' });
    const first = await User.create({ name: 'First agent', email: 'first-performance-agent@test.local', created_by: owner._id });
    const second = await User.create({ name: 'Second agent', email: 'second-performance-agent@test.local', created_by: owner._id });
    const outsider = await User.create({ name: 'Outside agent', email: 'outside-performance-agent@test.local', created_by: otherOwner._id });
    const contact = await Contact.create({ name: 'Customer', phone_number: '3001', source: 'whatsapp', user_id: owner._id, created_by: owner._id });
    const outsideContact = await Contact.create({ name: 'Outside customer', phone_number: '9001', source: 'whatsapp', user_id: otherOwner._id, created_by: otherOwner._id });
    const t0 = new Date('2026-11-10T10:00:00.000Z');
    const t2 = new Date('2026-11-10T10:02:00.000Z');
    const t3 = new Date('2026-11-10T10:03:00.000Z');
    const t4 = new Date('2026-11-10T10:04:00.000Z');
    await AgentAssignmentEvent.create({ user_id: owner._id, contact_id: contact._id, agent_id: first._id, source: 'automatic', created_at: t0 });
    await AgentAssignmentEvent.create({ user_id: otherOwner._id, contact_id: outsideContact._id, agent_id: outsider._id, source: 'automatic', created_at: t0 });
    await Message.create([
      { user_id: owner._id, contact_id: contact._id, direction: 'inbound', content: 'Help', created_at: t0 },
      { user_id: owner._id, contact_id: contact._id, direction: 'outbound', sent_by: first._id, content: 'Reply', created_at: t2 },
      { user_id: second._id, contact_id: contact._id, direction: 'outbound', message_type: 'system_messages', content: 'Chat marked as resolved by Second agent', created_at: t4 },
      { user_id: otherOwner._id, contact_id: outsideContact._id, direction: 'inbound', content: 'Private', created_at: t0 },
      { user_id: otherOwner._id, contact_id: outsideContact._id, direction: 'outbound', sent_by: outsider._id, content: 'Private reply', created_at: t2 }
    ]);
    await ChatTransfer.create({ user_id: owner._id, contact_id: contact._id, whatsapp_phone_number_id: 'phone', from_agent_id: first._id, to_agent_id: second._id, transferred_by: first._id, destination_type: 'agent', status: 'assigned', created_at: t3 });

    const res = response();
    await getAgentPerformanceReport({ user: { owner_id: owner._id }, query: { start_date: '2026-11-01', end_date: '2026-11-30' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.summary.agents, 2);
    assert.equal(res.body.data.summary.conversations_assigned, 1);
    assert.equal(res.body.data.summary.conversations_closed, 1);
    assert.equal(res.body.data.summary.transfers, 1);
    assert.equal(res.body.data.summary.average_first_response_ms, 120000);
    const firstRow = res.body.data.agents.find((row) => row.agent.name === 'First agent');
    const secondRow = res.body.data.agents.find((row) => row.agent.name === 'Second agent');
    assert.equal(firstRow.conversations_assigned, 1);
    assert.equal(firstRow.transfers_out, 1);
    assert.equal(firstRow.average_response_ms, 120000);
    assert.equal(secondRow.conversations_closed, 1);
    assert.equal(secondRow.transfers_in, 1);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
