// These tests run the real routes, middleware, controllers and User schema.
// Only the database calls of the User model are replaced with an in-memory store.
process.env.ACCESS_TOKEN_SECRET_KEY = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET_KEY = 'test-refresh-secret';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const cookieParser = require('cookie-parser');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const verifyJWT = require('../middleware/verifyJWT');

const PASSWORD = 'old-password';
const store = new Map();
let server;
let baseUrl;
let passwordHash;
let ids;

const query = (value) => {
    const promise = Promise.resolve(value);
    promise.exec = () => promise;
    return promise;
};

const stubDatabase = () => {
    User.findOne = (filter) => {
        const found = [...store.values()].find((raw) =>
            Object.entries(filter).every(([key, value]) => String(raw[key]) === String(value)));
        return query(found ? User.hydrate(found) : null);
    };
    User.find = () => query([...store.values()].map((raw) => User.hydrate(raw)));
    User.prototype.save = async function () {
        await this.validate();
        store.set(this.id, this.toObject());
        return this;
    };
    User.prototype.deleteOne = async function () {
        store.delete(this.id);
        return this;
    };
};

const addUser = (username, roles) => {
    const _id = new mongoose.Types.ObjectId();
    store.set(String(_id), {
        _id,
        username,
        password: passwordHash,
        roles: { User: 2001, ...roles },
        refreshToken: `refresh-token-of-${username}`
    });
    return String(_id);
};

const request = async (method, path, { token, body, cookie } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(baseUrl + path, { method, headers, body: body && JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { /* sendStatus returns plain text */ }
    return { status: res.status, text, json, cookie: res.headers.get('set-cookie')?.split(';')[0] };
};

const login = (username, password = PASSWORD) =>
    request('POST', '/login', { body: { username, password } });

const tokenFor = async (username) => (await login(username)).json.accessToken;

const assertNoSecrets = (res) => {
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.text, /"password"|"refreshToken"|\$2b\$/);
};

before(async () => {
    passwordHash = await bcrypt.hash(PASSWORD, 10);
    stubDatabase();
    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/login', require('../routes/loginRoute'));
    app.use('/refresh-token', require('../routes/refreshTokenRoute'));
    app.use(verifyJWT);
    app.use('/api/users', require('../routes/api/users'));
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
    store.clear();
    ids = {
        alice: addUser('alice'),
        bob: addUser('bob'),
        editor: addUser('editor', { Editor: 1984 }),
        admin: addUser('admin', { Admin: 5150 }),
        otherAdmin: addUser('otherAdmin', { Admin: 5150 })
    };
});

after(() => {
    server.closeAllConnections();
    server.close();
});

test('a request without a token cannot update a user', async () => {
    const res = await request('PUT', '/api/users', { body: { id: ids.alice, username: 'x' } });
    assert.equal(res.status, 401);
});

for (const actor of ['alice', 'editor']) {
    test(`${actor} cannot update another user`, async () => {
        const token = await tokenFor(actor);
        const res = await request('PUT', '/api/users', {
            token, body: { id: ids.bob, username: 'stolen', password: 'stolen' }
        });
        assert.equal(res.status, 403);
        assert.equal(store.get(ids.bob).username, 'bob');
        assert.equal(store.get(ids.bob).password, passwordHash);
    });
}

test('a non-Admin gets 403 for an unknown ID', async () => {
    const token = await tokenFor('alice');
    const id = String(new mongoose.Types.ObjectId());
    const res = await request('PUT', '/api/users', { token, body: { id, username: 'x' } });
    assert.equal(res.status, 403);
});

test('an ID that is not a string is rejected', async () => {
    const token = await tokenFor('alice');
    for (const id of [{ $ne: null }, [ids.alice]]) {
        const res = await request('PUT', '/api/users', { token, body: { id, username: 'x' } });
        assert.equal(res.status, 400);
    }
});

test('a user can update their own username, and the password does not change', async () => {
    const token = await tokenFor('alice');
    const res = await request('PUT', '/api/users', { token, body: { id: ids.alice, username: 'alice2' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.username, 'alice2');
    assert.equal((await login('alice2')).status, 200);
});

test('a token stays bound to its account when another user takes the old username', async () => {
    const token = await tokenFor('alice');
    await request('PUT', '/api/users', { token, body: { id: ids.alice, username: 'alice2' } });
    const newAlice = addUser('alice');
    const res = await request('PUT', '/api/users', { token, body: { id: newAlice, password: 'stolen' } });
    assert.equal(res.status, 403);
});

test('a refreshed access token can update the own account', async () => {
    const { cookie } = await login('alice');
    const refreshed = await request('GET', '/refresh-token', { cookie });
    const res = await request('PUT', '/api/users', {
        token: refreshed.json.accessToken, body: { id: ids.alice, username: 'alice2' }
    });
    assert.equal(res.status, 200);
});

test('an Admin can update a non-Admin user', async () => {
    const token = await tokenFor('admin');
    const res = await request('PUT', '/api/users', { token, body: { id: ids.bob, username: 'bob2' } });
    assert.equal(res.status, 200);
    assert.equal(store.get(ids.bob).username, 'bob2');
});

test('an Admin can update their own account', async () => {
    const token = await tokenFor('admin');
    const res = await request('PUT', '/api/users', { token, body: { id: ids.admin, password: 'new-password' } });
    assertNoSecrets(res);
    assert.equal((await login('admin', 'new-password')).status, 200);
});

test('an Admin cannot update another Admin account', async () => {
    const token = await tokenFor('admin');
    const res = await request('PUT', '/api/users', { token, body: { id: ids.otherAdmin, username: 'x' } });
    assert.equal(res.status, 409);
    assert.equal(store.get(ids.otherAdmin).username, 'otherAdmin');
});

test('a new password is hashed, and the user can log in with it', async () => {
    const token = await tokenFor('alice');
    const res = await request('PUT', '/api/users', { token, body: { id: ids.alice, password: 'new-password' } });
    assert.equal(res.status, 200);
    const saved = store.get(ids.alice).password;
    assert.notEqual(saved, 'new-password');
    assert.equal(await bcrypt.compare('new-password', saved), true);
    assert.equal((await login('alice', 'new-password')).status, 200);
    assert.equal((await login('alice', PASSWORD)).status, 401);
});

test('a password that is not a string is rejected', async () => {
    const token = await tokenFor('alice');
    const res = await request('PUT', '/api/users', { token, body: { id: ids.alice, password: 12345 } });
    assert.equal(res.status, 400);
    assert.equal(store.get(ids.alice).password, passwordHash);
});

test('the user list contains no secrets', async () => {
    const res = await request('GET', '/api/users', { token: await tokenFor('admin') });
    assertNoSecrets(res);
    assert.equal(res.json.data.length, 5);
});

test('the get, update and delete responses contain no secrets', async () => {
    const token = await tokenFor('admin');
    assertNoSecrets(await request('GET', `/api/users/${ids.bob}`, { token }));
    assertNoSecrets(await request('PUT', '/api/users', { token, body: { id: ids.bob, password: 'new-password' } }));
    assertNoSecrets(await request('DELETE', `/api/users/${ids.bob}`, { token }));
});
