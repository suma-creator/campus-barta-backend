const base = 'http://localhost:3000/api/auth';
const email = 'student' + Date.now() + '@test.com';

async function call(path, method, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

(async () => {
  console.log('1. Register:', await call('/register', 'POST', { name: 'Test Student', email, password: '123456' }));
  console.log('2. Wrong password:', await call('/login', 'POST', { email, password: 'wrong' }));
  const login = await call('/login', 'POST', { email, password: '123456' });
  console.log('3. Login:', login);
  console.log('4. Me:', await call('/me', 'GET', null, login.data.token));
  console.log('5. Me without token:', await call('/me', 'GET'));
})();