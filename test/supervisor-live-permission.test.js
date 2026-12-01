import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Role, RolePermission, Team, TeamPermission, User } from '../models/index.js';
import { checkPermission } from '../middlewares/permission.js';
import { requireNonAgent } from '../routes/conversation-report.routes.js';
import { ensureSupervisorLivePermission } from '../utils/fix-platform-data.js';
import { getPermissions } from '../controllers/team.controller.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

const runMiddleware = async (middleware, req) => {
  const res = response();
  let nextCalled = false;
  await middleware(req, res, () => { nextCalled = true; });
  return { res, nextCalled };
};

test('Supervisor Live permission is assignable to one agent team without opening other reports', async () => {
  const databaseName = `wapi_supervisor_permission_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const [userRole, adminRole, superAdminRole, agentRole] = await Role.create([
      { name: 'user' },
      { name: 'admin' },
      { name: 'super_admin' },
      { name: 'agent' }
    ]);
    const owner = await User.create({ name: 'Permission owner', email: 'supervisor-permission-owner@test.local', role_id: userRole._id });
    const supervisorTeam = await Team.create({ user_id: owner._id, name: 'Supervisors' });
    const regularTeam = await Team.create({ user_id: owner._id, name: 'Regular agents' });
    const supervisor = await User.create({ name: 'Supervisor agent', email: 'supervisor-permitted@test.local', created_by: owner._id, role_id: agentRole._id, team_id: supervisorTeam._id });
    const regularAgent = await User.create({ name: 'Regular agent', email: 'supervisor-denied@test.local', created_by: owner._id, role_id: agentRole._id, team_id: regularTeam._id });

    const permission = await ensureSupervisorLivePermission();
    assert.equal(permission.slug, 'view.supervisor_live');
    assert.equal(await RolePermission.countDocuments({ role_id: { $in: [userRole._id, adminRole._id, superAdminRole._id] }, permission_id: permission._id }), 3);

    const picker = response();
    await getPermissions({ user: { id: owner._id } }, picker);
    assert.equal(picker.statusCode, 200);
    assert.ok(picker.body.data.some((group) => group.module === 'supervisor_live' && group.submodules.some((item) => item.slug === 'view.supervisor_live')));

    await TeamPermission.create({ team_id: supervisorTeam._id, permission_id: permission._id });

    const guard = checkPermission('view.supervisor_live');
    const permitted = await runMiddleware(guard, { user: { _id: supervisor._id, id: supervisor._id, owner_id: owner._id, role: 'agent', role_id: agentRole.toObject(), team_id: supervisorTeam._id } });
    assert.equal(permitted.nextCalled, true);

    const denied = await runMiddleware(guard, { user: { _id: regularAgent._id, id: regularAgent._id, owner_id: owner._id, role: 'agent', role_id: agentRole.toObject(), team_id: regularTeam._id } });
    assert.equal(denied.nextCalled, false);
    assert.equal(denied.res.statusCode, 403);
    assert.equal(denied.res.body.message, 'Access denied: Team permission missing');

    const ownerAllowed = await runMiddleware(guard, { user: { _id: owner._id, id: owner._id, owner_id: owner._id, role: 'user', role_id: userRole.toObject() } });
    assert.equal(ownerAllowed.nextCalled, true);

    const otherReportGuard = await runMiddleware(requireNonAgent, { user: { role: 'agent', role_id: agentRole.toObject() } });
    assert.equal(otherReportGuard.nextCalled, false);
    assert.equal(otherReportGuard.res.statusCode, 403);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
