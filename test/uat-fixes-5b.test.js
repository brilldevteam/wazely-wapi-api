import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { ChatAssignment, Contact, User, WhatsappPhoneNumber, WhatsappWaba } from '../models/index.js';
import { updateChatStatus } from '../controllers/chat.controller.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

test('resolving requires an owned WhatsApp number and updates only this workspace assignments', async () => {
  const dbName = `wapi_uat5b_resolve_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${dbName}`, { autoIndex: false, autoCreate: false });
  try {
    const ownerA = await User.create({ name: 'Owner A', email: 'uat5b-owner-a@test.local' });
    const ownerB = await User.create({ name: 'Owner B', email: 'uat5b-owner-b@test.local' });
    const agentA = await User.create({ name: 'Agent A', email: 'uat5b-agent-a@test.local', created_by: ownerA._id });
    const agentB = await User.create({ name: 'Agent B', email: 'uat5b-agent-b@test.local', created_by: ownerB._id });
    const wabaA = await WhatsappWaba.create({ user_id: ownerA._id, name: 'Owner A WABA' });
    const phoneA = await WhatsappPhoneNumber.create({
      user_id: ownerA._id,
      waba_id: wabaA._id,
      phone_number_id: `uat5b-${Date.now()}`,
      display_phone_number: '97460000002'
    });
    const contact = await Contact.create({
      name: 'Shared-number customer',
      phone_number: '97470000002',
      created_by: ownerA._id,
      user_id: ownerA._id,
      chat_status: 'open'
    });
    const assignmentA = await ChatAssignment.create({
      sender_number: contact.phone_number,
      receiver_number: phoneA.display_phone_number,
      agent_id: agentA._id,
      assigned_by: ownerA._id,
      whatsapp_phone_number_id: String(phoneA._id),
      status: 'assigned',
      is_solved: false
    });
    const assignmentB = await ChatAssignment.create({
      sender_number: contact.phone_number,
      receiver_number: phoneA.display_phone_number,
      agent_id: agentB._id,
      assigned_by: ownerB._id,
      whatsapp_phone_number_id: String(phoneA._id),
      status: 'assigned',
      is_solved: false
    });

    const missingPhone = response();
    await updateChatStatus({
      user: { id: ownerA._id, owner_id: ownerA._id, role: 'user', name: 'Owner A' },
      body: { contact_id: contact._id, status: 'resolved' }
    }, missingPhone);
    assert.equal(missingPhone.statusCode, 400);
    assert.equal((await Contact.findById(contact._id).lean()).chat_status, 'open');
    assert.equal((await ChatAssignment.findById(assignmentA._id).lean()).is_solved, false);
    assert.equal((await ChatAssignment.findById(assignmentB._id).lean()).is_solved, false);

    const validPhone = response();
    await updateChatStatus({
      user: { id: ownerA._id, owner_id: ownerA._id, role: 'user', name: 'Owner A' },
      body: { contact_id: contact._id, whatsapp_phone_number_id: String(phoneA._id), status: 'resolved' }
    }, validPhone);
    assert.equal(validPhone.statusCode, 200);
    assert.equal((await ChatAssignment.findById(assignmentA._id).lean()).is_solved, true);
    assert.equal((await ChatAssignment.findById(assignmentB._id).lean()).is_solved, false);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
