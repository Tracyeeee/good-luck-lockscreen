import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Entitlements } from '../src/entitlements.mjs';

test('accounts recover access and grants cannot be duplicated or reassigned',()=>{
  const db=new DatabaseSync(':memory:'), service=new Entitlements(db);
  try {
    const alice=service.register('alice','correct horse battery'),bob=service.register('bobby','another secure password');
    const token=service.login('ALICE','correct horse battery');
    assert.equal(service.authenticate(token),alice);
    assert.throws(()=>service.login('alice','incorrect password'));
    service.grant('paid-order',alice,5);service.grant('paid-order',alice,5);
    assert.throws(()=>service.grant('paid-order',bob,5));
    assert.equal(service.balance(alice),5);
    const work='a'.repeat(64);
    assert.equal(service.unlock(alice,work),true);
    assert.equal(service.unlock(alice,work),false);
    assert.equal(service.balance(alice),4);
    assert.throws(()=>service.unlock(bob,work),/INSUFFICIENT_CREDITS/);
    assert.equal(service.balance(bob),0);
  } finally {db.close()}
});

test('generation reserves once, releases failures, and commits successful work once',()=>{
  const db=new DatabaseSync(':memory:'), service=new Entitlements(db);
  try {
    const alice=service.register('alice','correct horse battery'),bob=service.register('bobby','another secure password');
    service.grant('order-one',alice,1);
    const request='generation-request-001', work='a'.repeat(64);
    service.reserve(alice,request);service.reserve(alice,request);
    assert.equal(service.balance(alice),0);
    assert.throws(()=>service.reserve(bob,request),/RESERVATION_MISMATCH/);
    assert.throws(()=>service.reserve(alice,'generation-request-002'),/INSUFFICIENT_CREDITS/);
    service.release(alice,request);service.release(alice,request);
    assert.equal(service.balance(alice),1);
    assert.throws(()=>service.finish(alice,request,work),/RESERVATION_CLOSED/);
    service.reserve(alice,'generation-request-002');
    service.finish(alice,'generation-request-002',work);
    service.finish(alice,'generation-request-002',work);
    assert.equal(service.balance(alice),0);
    assert.throws(()=>service.finish(alice,'generation-request-002','b'.repeat(64)),/RESERVATION_MISMATCH/);
    assert.throws(()=>service.release(alice,'generation-request-002'),/RESERVATION_CLOSED/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM unlocked_works').get().n,1);
  } finally {db.close()}
});
