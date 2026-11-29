import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { ChatAssignment, Contact, Message, User } from '../models/index.js';
import { getConversationReport } from '../controllers/conversation-report.controller.js';

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('conversation report calculates workspace metrics and excludes another tenant', async () => {
  const databaseName = `wapi_conversation_report_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Report owner', email: 'report-owner@test.local' });
    const foreignOwner = await User.create({ name: 'Foreign owner', email: 'report-foreign@test.local' });
    const agent = await User.create({ name: 'Agent', email: 'report-agent@test.local', created_by: owner._id });
    const answered = await Contact.create({ name: 'Answered', phone_number: '1001', source: 'whatsapp', user_id: owner._id, created_by: owner._id, chat_status: 'open' });
    const unanswered = await Contact.create({ name: 'Unanswered', phone_number: '1002', source: 'instagram', user_id: owner._id, created_by: owner._id, chat_status: 'resolved' });
    const foreign = await Contact.create({ name: 'Foreign', phone_number: '9001', source: 'whatsapp', user_id: foreignOwner._id, created_by: foreignOwner._id });
    const within = new Date('2026-11-15T10:00:00.000Z');
    await Message.create([
      { user_id: owner._id, contact_id: answered._id, direction: 'inbound', content: 'Hello', created_at: within, wa_timestamp: within },
      { user_id: owner._id, contact_id: answered._id, direction: 'outbound', content: 'Hi', created_at: new Date('2026-11-15T10:01:00Z') },
      { user_id: owner._id, contact_id: unanswered._id, direction: 'inbound', content: 'Help', created_at: within },
      { user_id: foreignOwner._id, contact_id: foreign._id, direction: 'inbound', content: 'Foreign', created_at: within }
    ]);
    await ChatAssignment.create({ sender_number: answered.phone_number, receiver_number: 'business', agent_id: agent._id, assigned_by: owner._id, whatsapp_phone_number_id: 'phone' });

    const res = response();
    await getConversationReport({ user: { owner_id: owner._id }, query: { start_date: '2026-11-01', end_date: '2026-11-30' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.totals, { conversations: 2, unanswered: 1, unassigned: 1 });
    assert.deepEqual(res.body.data.status, { new: 2, open: 1, closed: 1 });
    assert.deepEqual(res.body.data.messages, { incoming: 2, outgoing: 1, total: 3 });
    assert.equal(res.body.data.channels.find((item) => item.channel === 'whatsapp').count, 1);
    assert.equal(res.body.data.channels.find((item) => item.channel === 'instagram').count, 1);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
