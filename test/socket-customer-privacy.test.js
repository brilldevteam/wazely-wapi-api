import test from 'node:test';
import assert from 'node:assert/strict';
import { setupSocketSecurity, updateSocketPrivacy } from '../utils/socket-security.js';

const makeSocket = ({ userId, ownerId, hideCustomerIdentity }) => {
  const events = [];
  return {
    data: { auth: { userId, ownerId, role: userId === ownerId ? 'user' : 'agent', hideCustomerIdentity } },
    rooms: new Set([`user_${userId}`, userId, `user_${ownerId}`, ownerId]),
    events,
    emit(event, payload) { events.push({ event, payload }); return true; }
  };
};

test('socket events preserve owner data and mask the same payload for protected agents', () => {
  const ownerId = '000000000000000000000001';
  const maskedAgentId = '000000000000000000000002';
  const visibleAgentId = '000000000000000000000003';
  const contactId = '000000000000000000000004';
  const foreignOwnerId = '000000000000000000000005';
  const customerNumber = '000555888888';
  const businessNumber = '000999111111';
  const customerName = 'Socket Synthetic Person';

  const owner = makeSocket({ userId: ownerId, ownerId, hideCustomerIdentity: false });
  const maskedAgent = makeSocket({ userId: maskedAgentId, ownerId, hideCustomerIdentity: true });
  const visibleAgent = makeSocket({ userId: visibleAgentId, ownerId, hideCustomerIdentity: false });
  const foreign = makeSocket({ userId: foreignOwnerId, ownerId: foreignOwnerId, hideCustomerIdentity: false });
  const io = {
    emit() { return true; },
    use() {},
    sockets: { sockets: new Map([['owner', owner], ['masked', maskedAgent], ['visible', visibleAgent], ['foreign', foreign]]) }
  };
  setupSocketSecurity(io);

  const payload = {
    user_id: ownerId,
    contact_id: contactId,
    contact_name: customerName,
    direction: 'inbound',
    sender: { id: customerNumber, name: customerName },
    recipient: { id: businessNumber, name: businessNumber },
    sender_number: customerNumber,
    recipient_number: businessNumber
  };
  io.emit('whatsapp:message', payload);

  assert.deepEqual(owner.events[0].payload, payload);
  assert.deepEqual(visibleAgent.events[0].payload, payload);
  assert.equal(foreign.events.length, 0);
  const maskedPayload = maskedAgent.events[0].payload;
  assert.equal(JSON.stringify(maskedPayload).includes(customerNumber), false);
  assert.equal(JSON.stringify(maskedPayload).includes(customerName), false);
  assert.equal(maskedPayload.sender.id, contactId);
  assert.equal(maskedPayload.recipient.id, businessNumber);

  assert.equal(updateSocketPrivacy(io, visibleAgentId, true), 1);
  assert.deepEqual(visibleAgent.events.at(-1), {
    event: 'customer-privacy:changed',
    payload: { is_phoneno_hide: true }
  });
  io.emit('whatsapp:message', payload);
  const nextVisiblePayload = visibleAgent.events.at(-1).payload;
  assert.equal(JSON.stringify(nextVisiblePayload).includes(customerNumber), false);
  assert.equal(nextVisiblePayload.recipient.id, businessNumber);
});
