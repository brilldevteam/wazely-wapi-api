import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Contact, Message, User } from '../models/index.js';
import { getResponseTimeReport } from '../controllers/conversation-report.controller.js';

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('response-time report pairs replies, keeps unanswered chats, and uses exact resolution events', async () => {
  const databaseName = `wapi_response_report_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Response owner', email: 'response-owner@test.local' });
    const answered = await Contact.create({ name: 'Answered', phone_number: '2001', source: 'whatsapp', user_id: owner._id, created_by: owner._id, chat_status: 'resolved' });
    const unanswered = await Contact.create({ name: 'Unanswered', phone_number: '2002', source: 'instagram', user_id: owner._id, created_by: owner._id });
    const t0 = new Date('2026-11-10T10:00:00.000Z');
    const t1 = new Date('2026-11-10T10:01:00.000Z');
    const t3 = new Date('2026-11-10T10:03:00.000Z');
    const t10 = new Date('2026-11-10T10:10:00.000Z');
    await Message.create([
      { user_id: owner._id, contact_id: answered._id, direction: 'inbound', content: 'One', created_at: t0 },
      { user_id: owner._id, contact_id: answered._id, direction: 'inbound', content: 'Two', created_at: t1 },
      { user_id: owner._id, contact_id: answered._id, direction: 'outbound', content: 'Reply', created_at: t3 },
      { user_id: owner._id, contact_id: unanswered._id, direction: 'inbound', content: 'Waiting', created_at: t0 },
      { user_id: owner._id, contact_id: answered._id, direction: 'outbound', message_type: 'system_messages', content: 'Chat marked as resolved by Admin', created_at: t10 }
    ]);

    const res = response();
    await getResponseTimeReport({ user: { owner_id: owner._id }, query: { start_date: '2026-11-01', end_date: '2026-11-30' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.summary.conversations, 2);
    assert.equal(res.body.data.summary.answered, 1);
    assert.equal(res.body.data.summary.unanswered, 1);
    assert.equal(res.body.data.summary.average_first_response_ms, 180000);
    assert.equal(res.body.data.summary.average_response_ms, 150000);
    assert.equal(res.body.data.summary.average_resolution_ms, 600000);
    const answeredRow = res.body.data.conversations.find((row) => row.contact.name === 'Answered');
    assert.equal(answeredRow.resolution_ms, 600000);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
