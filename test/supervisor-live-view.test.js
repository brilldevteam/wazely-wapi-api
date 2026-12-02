import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { ChatAssignment, Contact, Message, User } from '../models/index.js';
import { getSupervisorLiveView } from '../controllers/conversation-report.controller.js';
import { customerAlias } from '../utils/customer-privacy.js';

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('supervisor live view is tenant-safe, identifies attention states, and supports an authorized agent', async () => {
  const databaseName = `wapi_supervisor_live_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Supervisor owner', email: 'supervisor-owner@test.local' });
    const otherOwner = await User.create({ name: 'Other supervisor owner', email: 'other-supervisor-owner@test.local' });
    const agent = await User.create({ name: 'Visible agent', email: 'visible-supervisor-agent@test.local', created_by: owner._id, is_phoneno_hide: false });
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
    assert.equal(agentView.body.data.conversations[0].contact.name, 'Needs reply');
    assert.equal(agentView.body.data.conversations[0].contact.phone_number, '4001');

    await User.updateOne({ _id: agent._id }, { $set: { is_phoneno_hide: true } });
    const maskedView = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: agent._id, role: 'agent', is_phoneno_hide: false }, query: {} }, maskedView);
    assert.equal(maskedView.statusCode, 200);
    assert.equal(maskedView.body.data.summary.conversations, 1);
    assert.equal(maskedView.body.data.conversations[0].contact.name, customerAlias(contact._id));
    assert.equal(maskedView.body.data.conversations[0].contact.phone_number, null);
    assert.equal(maskedView.body.data.customer_phone_hidden, true);
    assert.equal(JSON.stringify(maskedView.body).includes('4001'), false);

    const phoneSearch = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: agent._id, role: 'agent' }, query: { search: '4001' } }, phoneSearch);
    assert.equal(phoneSearch.statusCode, 200);
    assert.equal(phoneSearch.body.data.summary.conversations, 0);

    const nameSearch = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: agent._id, role: 'agent' }, query: { search: 'Needs reply' } }, nameSearch);
    assert.equal(nameSearch.statusCode, 200);
    assert.equal(nameSearch.body.data.summary.conversations, 1);
    assert.equal(nameSearch.body.data.conversations[0].contact.name, customerAlias(contact._id));

    const ownerSearch = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: owner._id, role: 'user' }, query: { search: '4001' } }, ownerSearch);
    assert.equal(ownerSearch.statusCode, 200);
    assert.equal(ownerSearch.body.data.summary.conversations, 1);
    assert.equal(ownerSearch.body.data.conversations[0].contact.phone_number, '4001');
    assert.equal(ownerSearch.body.data.customer_phone_hidden, false);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
