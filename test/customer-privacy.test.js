import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { User } from '../models/index.js';
import {
  customerAlias,
  getCustomerPrivacy,
  sanitizeContactProfile,
  sanitizeContactRecords,
  sanitizeConversationList,
  sanitizeMessageLogs,
  sanitizeMessages
} from '../utils/customer-privacy.js';

test('protected agent responses contain stable aliases and no customer identity', async () => {
  const databaseName = `wapi_customer_privacy_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Privacy owner', email: 'privacy-owner@test.local' });
    const agent = await User.create({
      name: 'Privacy agent',
      email: 'privacy-agent@test.local',
      created_by: owner._id,
      is_phoneno_hide: true
    });
    const contactId = new mongoose.Types.ObjectId();
    const customerName = 'Synthetic Hidden Person';
    const customerPhone = '000555123456';
    const businessPhone = '000999000000';
    const req = { user: { id: agent._id, owner_id: owner._id, role: 'agent' } };

    const privacy = await getCustomerPrivacy(req);
    assert.equal(privacy.hideCustomerIdentity, true);

    const chats = sanitizeConversationList([{
      contact: { id: String(contactId), name: customerName, number: customerPhone, phone_number: customerPhone, avatar: `https://files.test/${customerPhone}.jpg` },
      lastMessage: { direction: 'inbound', sender: { id: customerPhone, name: customerName }, recipient: { id: businessPhone, name: businessPhone } }
    }], true);
    assert.equal(chats[0].contact.name, customerAlias(contactId));
    assert.equal(chats[0].contact.number, null);
    assert.equal(chats[0].lastMessage.sender.id, String(contactId));
    assert.equal(chats[0].lastMessage.recipient.id, businessPhone);

    const messages = sanitizeMessages([
      { direction: 'inbound', sender_number: customerPhone, recipient_number: businessPhone, sender: { id: customerPhone, name: customerName }, recipient: { id: businessPhone, name: businessPhone } },
      { direction: 'outbound', sender_number: businessPhone, recipient_number: customerPhone, sender: { id: businessPhone, name: businessPhone }, recipient: { id: customerPhone, name: customerName } }
    ], contactId, true);
    assert.equal(messages[0].sender_number, null);
    assert.equal(messages[0].recipient_number, businessPhone);
    assert.equal(messages[1].sender_number, businessPhone);
    assert.equal(messages[1].recipient_number, null);

    const profile = sanitizeContactProfile({ contact: { name: customerName, phone_number: customerPhone, whatsapp_username: customerName } }, contactId, true);
    const contacts = sanitizeContactRecords([{ _id: contactId, name: customerName, phone_number: customerPhone }], true);
    const logs = sanitizeMessageLogs([{ id: 'log', contact_id: contactId, contact: customerName, phone_number: customerPhone }], true);
    const serialized = JSON.stringify({ chats, messages, profile, contacts, logs });
    assert.equal(serialized.includes(customerName), false);
    assert.equal(serialized.includes(customerPhone), false);

    await User.updateOne({ _id: agent._id }, { $set: { is_phoneno_hide: false } });
    const freshRequest = { user: { id: agent._id, owner_id: owner._id, role: 'agent', is_phoneno_hide: true } };
    assert.equal((await getCustomerPrivacy(freshRequest)).hideCustomerIdentity, false);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
