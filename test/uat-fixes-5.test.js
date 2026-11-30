import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { ChatAssignment, Contact, Role, User, WhatsappPhoneNumber, WhatsappWaba } from '../models/index.js';
import { updateChatStatus } from '../controllers/chat.controller.js';
import { createContact } from '../controllers/contact.controller.js';
import { displayChannel, displayLabel, displayStatus, formatBusinessDateTime } from '../controllers/conversation-report.controller.js';
import { attachConversationAssignments } from '../controllers/unified-whatsapp.controller.js';

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const withDatabase = async (name, run) => {
  await mongoose.connect(`mongodb://127.0.0.1:27017/${name}`, { autoIndex: false, autoCreate: false });
  try { await run(); } finally { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
};

test('owner resolve marks every matching current assignment solved even when the business-number pair differs', async () => {
  await withDatabase(`wapi_uat5_resolve_${process.pid}_${Date.now()}`, async () => {
    const owner = await User.create({ name: 'Resolve owner', email: 'uat5-resolve-owner@test.local' });
    const agent = await User.create({ name: 'Resolve agent', email: 'uat5-resolve-agent@test.local', created_by: owner._id });
    const waba = await WhatsappWaba.create({ user_id: owner._id, name: 'Resolve test WABA' });
    const phone = await WhatsappPhoneNumber.create({ user_id: owner._id, waba_id: waba._id, phone_number_id: `uat5-${Date.now()}`, display_phone_number: '97460000001' });
    const contact = await Contact.create({ name: 'Resolved customer', phone_number: '70000001', created_by: owner._id, user_id: owner._id });
    const assignment = await ChatAssignment.create({ sender_number: contact.phone_number, receiver_number: 'real-business-number', agent_id: agent._id, assigned_by: owner._id, whatsapp_phone_number_id: String(phone._id), status: 'assigned', is_solved: false });
    const res = response();
    await updateChatStatus({ user: { id: owner._id, owner_id: owner._id, role: 'user', name: 'Owner' }, body: { contact_id: contact._id, whatsapp_phone_number_id: String(phone._id), status: 'resolved' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal((await ChatAssignment.findById(assignment._id).lean()).is_solved, true);
  });
});

test('resolved inbox rows retain the latest handling agent while solved ownership remains read-only', async () => {
  await withDatabase(`wapi_uat5_label_${process.pid}_${Date.now()}`, async () => {
    const role = await Role.create({ name: 'agent' });
    const owner = await User.create({ name: 'Inbox owner', email: 'uat5-inbox-owner@test.local' });
    const agent = await User.create({ name: 'Handling agent', email: 'uat5-handling-agent@test.local', created_by: owner._id, role_id: role._id });
    await ChatAssignment.create({ sender_number: '70000002', receiver_number: 'business', agent_id: agent._id, assigned_by: owner._id, whatsapp_phone_number_id: 'phone-id', status: 'assigned', is_solved: true });
    const [chat] = await attachConversationAssignments({ ownerId: owner._id, currentUserId: owner._id, whatsappPhoneNumberId: 'phone-id', businessNumber: 'business', chats: [{ contact: { phone_number: '70000002', chat_status: 'resolved' } }] });
    assert.equal(chat.assignment.status, 'assigned');
    assert.equal(chat.assignment.agent.name, 'Handling agent');
    assert.equal(chat.assignment.is_mine, false);
  });
});

test('contacts manually created by an agent belong to the workspace owner', async () => {
  await withDatabase(`wapi_uat5_contact_${process.pid}_${Date.now()}`, async () => {
    const owner = await User.create({ name: 'Contact owner', email: 'uat5-contact-owner@test.local' });
    const agent = await User.create({ name: 'Contact agent', email: 'uat5-contact-agent@test.local', created_by: owner._id });
    const res = response();
    await createContact({ user: { id: agent._id, owner_id: owner._id, role: 'agent' }, body: { name: 'Manual customer', phone_number: '+97460000001' }, headers: {} }, res);
    assert.equal(res.statusCode, 201);
    const contact = await Contact.findById(res.body.data._id).lean();
    assert.equal(String(contact.created_by), String(owner._id));
    assert.equal(String(contact.user_id), String(owner._id));
  });
});

test('report export labels and values are reviewer friendly', () => {
  assert.equal(displayLabel('start_date'), 'Start date');
  assert.equal(displayChannel('whatsapp'), 'WhatsApp');
  assert.equal(displayStatus('resolved'), 'Resolved');
  assert.match(formatBusinessDateTime('2026-11-29T05:45:50.200Z', 'Asia/Qatar'), /29 Nov 2026/);
  assert.doesNotMatch(formatBusinessDateTime('2026-11-29T05:45:50.200Z', 'Asia/Qatar'), /T|Z/);
});
