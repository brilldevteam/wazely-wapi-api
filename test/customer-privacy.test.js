import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Contact, User } from '../models/index.js';
import { getContactById, getContacts } from '../controllers/contact.controller.js';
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
    const customerEmail = 'synthetic-hidden-person@test.invalid';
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

    const rawMessages = [{
      messageGroups: [{
        senderId: customerPhone,
        sender: { id: customerPhone, name: customerName },
        recipientId: businessPhone,
        recipient: { id: businessPhone, name: businessPhone },
        messages: [{
          direction: 'inbound',
          sender_number: customerPhone,
          recipient_number: businessPhone,
          metadata: {
            from: customerPhone,
            to: businessPhone,
            wa_id: customerPhone,
            profile: { name: customerName },
            contacts: [{ name: customerName, phones: [{ phone: customerPhone }], emails: [{ email: customerEmail }] }]
          }
        }]
      }, {
        senderId: businessPhone,
        sender: { id: businessPhone, name: businessPhone },
        recipientId: customerPhone,
        recipient: { id: customerPhone, name: customerName },
        messages: [{ direction: 'outbound', sender_number: businessPhone, recipient_number: customerPhone, metadata: { from: businessPhone, to: customerPhone } }]
      }]
    }];
    const messages = sanitizeMessages(rawMessages, contactId, true);
    assert.equal(messages[0].messageGroups[0].senderId, String(contactId));
    assert.equal(messages[0].messageGroups[0].sender.name, customerAlias(contactId));
    assert.equal(messages[0].messageGroups[0].recipientId, businessPhone);
    assert.equal(messages[0].messageGroups[0].messages[0].metadata.from, null);
    assert.equal(messages[0].messageGroups[0].messages[0].metadata.to, businessPhone);
    assert.equal(messages[0].messageGroups[1].senderId, businessPhone);
    assert.equal(messages[0].messageGroups[1].recipientId, String(contactId));
    assert.equal(messages[0].messageGroups[1].messages[0].metadata.from, businessPhone);
    assert.equal(messages[0].messageGroups[1].messages[0].metadata.to, null);

    const rawProfile = { contact: { name: customerName, phone_number: customerPhone, email: customerEmail, whatsapp_username: customerName, custom_fields: { home_address: 'Synthetic Street' } } };
    const rawContacts = [{ _id: contactId, name: customerName, phone_number: customerPhone, email: customerEmail, custom_fields: { alternate_phone: customerPhone }, metadata: { address: 'Synthetic Street' } }];
    const profile = sanitizeContactProfile(rawProfile, contactId, true);
    const contacts = sanitizeContactRecords(rawContacts, true);
    const logs = sanitizeMessageLogs([{ id: 'log', contact_id: contactId, contact: customerName, phone_number: customerPhone }], true);
    const serialized = JSON.stringify({ chats, messages, profile, contacts, logs });
    assert.equal(serialized.includes(customerName), false);
    assert.equal(serialized.includes(customerPhone), false);
    assert.equal(serialized.includes(customerEmail), false);
    assert.equal(serialized.includes('Synthetic Street'), false);

    await User.updateOne({ _id: agent._id }, { $set: { is_phoneno_hide: false } });
    const freshRequest = { user: { id: agent._id, owner_id: owner._id, role: 'agent', is_phoneno_hide: true } };
    assert.equal((await getCustomerPrivacy(freshRequest)).hideCustomerIdentity, false);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('owners and unmasked agents receive unchanged customer data', () => {
  const contactId = new mongoose.Types.ObjectId();
  const originalMessages = [{ direction: 'inbound', sender_number: '000555222222', sender: { id: '000555222222', name: 'Visible Person' } }];
  const originalContacts = [{ _id: contactId, name: 'Visible Person', phone_number: '000555222222', email: 'visible@test.invalid' }];

  assert.strictEqual(sanitizeMessages(originalMessages, contactId, false), originalMessages);
  assert.strictEqual(sanitizeContactRecords(originalContacts, false), originalContacts);
  assert.deepEqual(sanitizeMessages(originalMessages, contactId, false), originalMessages);
  assert.deepEqual(sanitizeContactRecords(originalContacts, false), originalContacts);
});

test('contact list and detail controllers hide direct identifiers and protected search ignores email', async () => {
  const databaseName = `wapi_customer_privacy_contacts_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  const response = () => ({
    statusCode: 200,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; }
  });

  try {
    const owner = await User.create({ name: 'Contact owner', email: 'contact-owner@test.local' });
    const agent = await User.create({
      name: 'Contact privacy agent',
      email: 'contact-agent@test.local',
      created_by: owner._id,
      is_phoneno_hide: true
    });
    const customerName = 'Directory Synthetic Person';
    const customerPhone = '000555777777';
    const customerEmail = 'directory-synthetic@test.invalid';
    const contact = await Contact.create({
      name: customerName,
      phone_number: customerPhone,
      email: customerEmail,
      user_id: owner._id,
      created_by: owner._id,
      custom_fields: { delivery_address: 'Synthetic Avenue', second_phone: customerPhone },
      metadata: { address: 'Synthetic Avenue' }
    });
    const agentUser = { id: agent._id, owner_id: owner._id, role: 'agent' };

    const listRes = response();
    await getContacts({ user: agentUser, query: {} }, listRes);
    assert.equal(listRes.statusCode, 200);
    const detailRes = response();
    await getContactById({ user: agentUser, params: { id: contact._id.toString() } }, detailRes);
    assert.equal(detailRes.statusCode, 200);

    const protectedPayload = JSON.stringify({ list: listRes.payload, detail: detailRes.payload });
    for (const secret of [customerName, customerPhone, customerEmail, 'Synthetic Avenue']) {
      assert.equal(protectedPayload.includes(secret), false, `protected contact payload leaked ${secret}`);
    }

    const searchRes = response();
    await getContacts({ user: agentUser, query: { search: customerEmail } }, searchRes);
    assert.equal(searchRes.statusCode, 200);
    assert.equal(searchRes.payload.data.contacts.length, 0);

    const ownerRes = response();
    await getContactById({ user: { id: owner._id, owner_id: owner._id, role: 'user' }, params: { id: contact._id.toString() } }, ownerRes);
    assert.equal(ownerRes.statusCode, 200);
    assert.equal(ownerRes.payload.data.name, customerName);
    assert.equal(ownerRes.payload.data.phone_number, customerPhone);
    assert.equal(ownerRes.payload.data.email, customerEmail);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
