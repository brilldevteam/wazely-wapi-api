import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { ChatAssignment, Contact, Message, User } from '../models/index.js';
import { getSupervisorLiveView } from '../controllers/conversation-report.controller.js';

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('supervisor live view is tenant-safe, identifies attention states, and supports an authorized agent', async () => {
  const databaseName = `wapi_supervisor_live_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Supervisor owner', email: 'supervisor-owner@test.local' });
    const otherOwner = await User.create({ name: 'Other supervisor owner', email: 'other-supervisor-owner@test.local' });
    const agent = await User.create({ name: 'Visible agent', email: 'visible-supervisor-agent@test.local', created_by: owner._id });
    const contact = await Contact.create({ name: 'Needs reply', phone_number: '4001', source: 'whatsapp', user_id: owner._id, created_by: owner._id });
    const otherContact = await Contact.create({ name: 'Private customer', phone_number: '9001', source: 'whatsapp', user_id: otherOwner._id, created_by: otherOwner._id });
    await ChatAssignment.create({ sender_number: '4001', receiver_number: 'business', agent_id: agent._id, assigned_by: owner._id, whatsapp_phone_number_id: 'phone' });
    await Message.create([
      { user_id: owner._id, contact_id: contact._id, direction: 'inbound', content: 'Please help', read_status: 'unread', is_seen: false, created_at: new Date('2026-11-29T08:00:00Z') },
      { user_id: otherOwner._id, contact_id: otherContact._id, direction: 'inbound', content: 'Private', created_at: new Date('2026-11-29T09:00:00Z') }
    ]);

    const res = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: owner._id, role: 'user' }, query: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.summary.conversations, 1);
    assert.equal(res.body.data.summary.unanswered, 1);
    assert.equal(res.body.data.conversations[0].assignment.agent.name, 'Visible agent');
    assert.equal(res.body.data.conversations[0].channel, 'WhatsApp');
    assert.equal(res.body.data.conversations[0].unread_count, 1);

    const agentView = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: agent._id, role: 'agent' }, query: {} }, agentView);
    assert.equal(agentView.statusCode, 200);
    assert.equal(agentView.body.data.summary.conversations, 1);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
