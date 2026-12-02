import crypto from 'crypto';
import mongoose from 'mongoose';
import { User } from '../models/index.js';

const idString = (value) => {
  const raw = value?._id ?? value;
  return raw === undefined || raw === null ? null : String(raw);
};

export const customerAlias = (contactId) => {
  const stableId = idString(contactId) || 'unknown';
  const code = crypto.createHash('sha256').update(stableId).digest('hex').slice(0, 4).toUpperCase();
  return `Customer · ${code}`;
};

export const getCustomerPrivacy = async (req) => {
  if (req.customerPrivacy) return req.customerPrivacy;

  const role = req.user?.role_id?.name || req.user?.role;
  const isAgent = role === 'agent';
  const ownerId = idString(req.user?.owner_id || req.user?.created_by || req.user?.id || req.user?._id);
  const agentId = isAgent ? idString(req.user?.id || req.user?._id) : null;
  let hideCustomerIdentity = false;

  if (isAgent) {
    const agent = mongoose.Types.ObjectId.isValid(agentId) && mongoose.Types.ObjectId.isValid(ownerId)
      ? await User.findOne({ _id: agentId, created_by: ownerId, deleted_at: null })
        .select('is_phoneno_hide')
        .lean()
      : null;
    // An agent record that cannot be resolved must never receive customer identity.
    hideCustomerIdentity = agent?.is_phoneno_hide ?? true;
  }

  req.customerPrivacy = { isAgent, hideCustomerIdentity, ownerId, agentId };
  return req.customerPrivacy;
};

const clone = (value) => value === undefined ? value : JSON.parse(JSON.stringify(value));

const DIRECT_IDENTIFIER_KEY_RE = /(e-?mail|phone|mobile|telephone|address|street|city|postal|zip|wa_?id|whatsapp|customer.?name|full.?name)/i;

const scrubDirectIdentifiers = (value) => {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach(scrubDirectIdentifiers);
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (DIRECT_IDENTIFIER_KEY_RE.test(key)) value[key] = null;
    else scrubDirectIdentifiers(nested);
  }
};

const maskedParty = (value, contactId, alias) => ({
  ...(value && typeof value === 'object' ? value : {}),
  id: contactId || null,
  name: alias,
  number: null,
  phone: null,
  phone_number: null,
  wa_id: null,
  from: null,
  to: null,
  jid: null,
  remoteJid: null
});

const sanitizeSharedContacts = (contacts, contactId, alias) => (contacts || []).map((contact) => ({
  ...contact,
  name: alias,
  formatted_name: alias,
  first_name: null,
  last_name: null,
  phones: [],
  phone_numbers: [],
  emails: [],
  addresses: [],
  wa_id: null
}));

const sanitizeMessageNode = (node, contactId, alias, inheritedDirection = null) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item) => sanitizeMessageNode(item, contactId, alias, inheritedDirection));
    return;
  }

  const nestedDirection = Array.isArray(node.messages)
    ? node.messages.find((message) => message?.direction)?.direction
    : null;
  const ownDirection = node.direction || (node.from_me === true ? 'outbound' : node.from_me === false ? 'inbound' : null);
  const direction = ownDirection || nestedDirection || inheritedDirection;
  if (direction === 'inbound') {
    if ('sender' in node) node.sender = maskedParty(node.sender, contactId, alias);
    for (const key of ['sender_number', 'senderNumber', 'sender_id', 'senderId', 'from', 'wa_id', 'remoteJid']) {
      if (key in node) node[key] = ['sender_id', 'senderId'].includes(key) ? contactId : null;
    }
    if (node.profile && typeof node.profile === 'object' && 'name' in node.profile) node.profile.name = alias;
  } else if (direction === 'outbound') {
    if ('recipient' in node) node.recipient = maskedParty(node.recipient, contactId, alias);
    for (const key of ['recipient_number', 'recipientNumber', 'recipient_id', 'recipientId', 'to', 'wa_id', 'remoteJid']) {
      if (key in node) node[key] = ['recipient_id', 'recipientId'].includes(key) ? contactId : null;
    }
  }

  if (Array.isArray(node.contacts)) node.contacts = sanitizeSharedContacts(node.contacts, contactId, alias);

  if (Array.isArray(node.users)) {
    node.users = node.users.map((user) => user?.id === 'current-user'
      ? user
      : { ...user, id: contactId || null, name: alias, number: null, phone_number: null });
  }

  Object.values(node).forEach((value) => sanitizeMessageNode(value, contactId, alias, direction));
};

export const sanitizeConversationList = (chats, hideCustomerIdentity) => {
  if (!hideCustomerIdentity) return chats;
  return (clone(chats) || []).map((chat) => {
    const contactId = idString(chat?.contact?.id || chat?.contact?._id);
    const alias = customerAlias(contactId);
    if (chat.contact) {
      chat.contact = {
        ...chat.contact,
        name: alias,
        number: null,
        phone: null,
        phone_number: null,
        wa_id: null,
        avatar: null,
        profile_picture_url: null
      };
    }
    if (chat.lastMessage) sanitizeMessageNode(chat.lastMessage, contactId, alias);
    return chat;
  });
};

export const sanitizeMessages = (messages, contactId, hideCustomerIdentity) => {
  if (!hideCustomerIdentity) return messages;
  const sanitized = clone(messages);
  sanitizeMessageNode(sanitized, idString(contactId), customerAlias(contactId));
  return sanitized;
};

export const sanitizeContactProfile = (payload, contactId, hideCustomerIdentity) => {
  if (!hideCustomerIdentity) return payload;
  const sanitized = clone(payload);
  const alias = customerAlias(contactId);
  if (sanitized?.contact) {
    sanitized.contact.name = alias;
    sanitized.contact.phone_number = null;
    sanitized.contact.phone = null;
    sanitized.contact.number = null;
    sanitized.contact.email = null;
    sanitized.contact.whatsapp_username = null;
    sanitized.contact.whatsapp_bsuid = null;
    sanitized.contact.avatar = null;
    sanitized.contact.profile_picture_url = null;
    scrubDirectIdentifiers(sanitized.contact.custom_fields);
    scrubDirectIdentifiers(sanitized.contact.metadata);
  }
  sanitizeMessageNode(sanitized?.media, idString(contactId), alias);
  return sanitized;
};

export const sanitizeMessageLogs = (logs, hideCustomerIdentity) => {
  if (!hideCustomerIdentity) return logs;
  return (logs || []).map((sourceLog) => ({
    ...clone(sourceLog),
    phone_number: null,
    contact: customerAlias(sourceLog.contact_id || sourceLog.id)
  }));
};

export const sanitizeContactRecord = (contact, hideCustomerIdentity) => {
  if (!hideCustomerIdentity) return contact;
  const id = idString(contact?._id || contact?.id);
  const sanitized = clone(contact);
  sanitized.name = customerAlias(id);
  for (const key of ['phone_number', 'phone', 'number', 'email', 'wa_id', 'whatsapp_lid', 'whatsapp_username', 'whatsapp_bsuid']) {
    if (key in sanitized) sanitized[key] = null;
  }
  if ('avatar' in sanitized) sanitized.avatar = null;
  scrubDirectIdentifiers(sanitized.custom_fields);
  scrubDirectIdentifiers(sanitized.metadata);
  return sanitized;
};

export const sanitizeContactRecords = (records, hideCustomerIdentity) =>
  hideCustomerIdentity ? (records || []).map((record) => sanitizeContactRecord(record, true)) : records;

const sanitizeSocketIdentityFields = (node, contactId, alias) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item) => sanitizeSocketIdentityFields(item, contactId, alias));
    return;
  }
  for (const key of ['contact_name', 'contactName', 'customer_name', 'customerName']) {
    if (key in node) node[key] = alias;
  }
  for (const key of ['contact_number', 'contactNumber', 'customer_number', 'customerNumber', 'customer_phone', 'customerPhone']) {
    if (key in node) node[key] = null;
  }
  if (node.contact && typeof node.contact === 'object') node.contact = sanitizeContactRecord(node.contact, true);
  Object.values(node).forEach((value) => sanitizeSocketIdentityFields(value, contactId, alias));
};

/** Recipient-specific sanitizing for events sent to protected agent sockets. */
export const sanitizeSocketPayload = (payload, hideCustomerIdentity) => {
  if (!hideCustomerIdentity || !payload || typeof payload !== 'object') return payload;
  const sanitized = clone(payload);
  const contactId = idString(
    sanitized.contact_id || sanitized.contactId || sanitized.contact?._id || sanitized.contact?.id || sanitized.message?.contact_id
  );
  const alias = customerAlias(contactId);
  sanitizeMessageNode(sanitized, contactId, alias);
  sanitizeSocketIdentityFields(sanitized, contactId, alias);
  return sanitized;
};
