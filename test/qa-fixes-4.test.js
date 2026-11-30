import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { ChatAssignment, Contact, User, WhatsappPhoneNumber, WhatsappWaba } from '../models/index.js';
import { getSupervisorLiveView } from '../controllers/conversation-report.controller.js';
import { updateChatStatus } from '../controllers/chat.controller.js';
import { togglePinChat, toggleSnooze } from '../controllers/unified-whatsapp.controller.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

const withDatabase = async (name, run) => {
  await mongoose.connect(`mongodb://127.0.0.1:27017/${name}`, { autoIndex: false, autoCreate: false });
  try {
    await run();
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
};

test('supervisor live view rejects a non-text search filter', async () => {
  await withDatabase(`wapi_qa4_search_${process.pid}_${Date.now()}`, async () => {
    const owner = await User.create({ name: 'Search owner', email: 'qa4-search-owner@test.local' });
    const res = response();
    await getSupervisorLiveView({ user: { owner_id: owner._id, id: owner._id, role: 'user' }, query: { search: ['a', 'b'] } }, res);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { success: false, error: 'Invalid search filter' });
  });
});

test('reopening changes only the latest assignment and does not restore an older agent access', async () => {
  await withDatabase(`wapi_qa4_reopen_${process.pid}_${Date.now()}`, async () => {
    const owner = await User.create({ name: 'Reopen owner', email: 'qa4-reopen-owner@test.local' });
    const agentA = await User.create({ name: 'Older agent', email: 'qa4-older-agent@test.local', created_by: owner._id });
    const agentB = await User.create({ name: 'Latest agent', email: 'qa4-latest-agent@test.local', created_by: owner._id });
    const waba = await WhatsappWaba.create({ user_id: owner._id, name: 'Reopen test WABA' });
    const phone = await WhatsappPhoneNumber.create({ user_id: owner._id, waba_id: waba._id, phone_number_id: `qa4-${Date.now()}`, display_phone_number: 'business' });
    const contact = await Contact.create({ name: 'Reopen customer', phone_number: 'qa4-contact', created_by: owner._id, user_id: owner._id, chat_status: 'resolved', is_pinned: false });
    const older = await ChatAssignment.create({ sender_number: 'qa4-contact', receiver_number: 'business', agent_id: agentA._id, assigned_by: owner._id, whatsapp_phone_number_id: String(phone._id), status: 'assigned', is_solved: true });
    const latest = await ChatAssignment.create({ sender_number: 'qa4-contact', receiver_number: 'business', agent_id: agentB._id, assigned_by: owner._id, whatsapp_phone_number_id: String(phone._id), status: 'assigned', is_solved: true });
    await ChatAssignment.updateOne({ _id: older._id }, { updated_at: new Date('2026-01-01T00:00:00Z') }, { timestamps: false });
    await ChatAssignment.updateOne({ _id: latest._id }, { updated_at: new Date('2026-02-01T00:00:00Z') }, { timestamps: false });

    const reopened = response();
    await updateChatStatus({
      user: { id: agentB._id, owner_id: owner._id, role: 'agent', name: 'Latest agent' },
      body: { contact_id: contact._id, whatsapp_phone_number_id: String(phone._id), status: 'open' }
    }, reopened);
    assert.equal(reopened.statusCode, 200);
    assert.equal((await ChatAssignment.findById(older._id).lean()).is_solved, true);
    assert.equal((await ChatAssignment.findById(latest._id).lean()).is_solved, false);

    const denied = response();
    await togglePinChat({
      user: { id: agentA._id, owner_id: owner._id, role: 'agent' },
      body: { contact_id: contact._id, whatsapp_phone_number_id: String(phone._id) }
    }, denied);
    assert.equal(denied.statusCode, 403);
    assert.equal((await Contact.findById(contact._id).lean()).is_pinned, false);
  });
});

test('another tenant cannot pin or snooze a contact', async () => {
  await withDatabase(`wapi_qa4_tenant_${process.pid}_${Date.now()}`, async () => {
    const ownerA = await User.create({ name: 'Contact owner', email: 'qa4-contact-owner@test.local' });
    const ownerB = await User.create({ name: 'Foreign owner', email: 'qa4-foreign-owner@test.local' });
    const contact = await Contact.create({ name: 'Private contact', phone_number: 'qa4-private', created_by: ownerA._id, user_id: ownerA._id, is_pinned: false, is_snoozed: false });

    const pin = response();
    await togglePinChat({ user: { id: ownerB._id, owner_id: ownerB._id, role: 'user' }, body: { contact_id: contact._id } }, pin);
    assert.equal(pin.statusCode, 404);

    const snooze = response();
    await toggleSnooze({ user: { id: ownerB._id, owner_id: ownerB._id, role: 'user' }, body: { contact_id: contact._id, is_snoozed: true } }, snooze);
    assert.equal(snooze.statusCode, 404);

    const unchanged = await Contact.findById(contact._id).lean();
    assert.equal(unchanged.is_pinned, false);
    assert.equal(unchanged.is_snoozed, false);
  });
});

test('an owner can still pin their own contact', async () => {
  await withDatabase(`wapi_qa4_owner_${process.pid}_${Date.now()}`, async () => {
    const owner = await User.create({ name: 'Pin owner', email: 'qa4-pin-owner@test.local' });
    const contact = await Contact.create({ name: 'Owned contact', phone_number: 'qa4-owned', created_by: owner._id, user_id: owner._id, is_pinned: false });
    const res = response();
    await togglePinChat({ user: { id: owner._id, owner_id: owner._id, role: 'user' }, body: { contact_id: contact._id } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.is_pinned, true);
    assert.equal((await Contact.findById(contact._id).lean()).is_pinned, true);
  });
});
