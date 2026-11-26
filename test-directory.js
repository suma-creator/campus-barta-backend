const base = 'http://localhost:3000/api';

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
  const admin = await call('/auth/login', 'POST', { email: 'admin@campus.com', password: 'admin123' });
  const adminToken = admin.data.token;

  const email = 'stu' + Date.now() + '@test.com';
  await call('/auth/register', 'POST', { name: 'Stu', email, password: '123456' });
  const stu = await call('/auth/login', 'POST', { email, password: '123456' });
  const stuToken = stu.data.token;

  console.log('1. No token (expect 401):', (await call('/directory/departments', 'GET')).status);

  const depts = await call('/directory/departments', 'GET', null, stuToken);
  console.log('2. Student sees departments (expect 200, 3 items):', depts.status, depts.data.length);
  const deptId = depts.data[0].id;

  console.log('3. Student adds faculty (expect 403):',
    (await call('/directory/faculty', 'POST', { name: 'X', designation: 'Y', department_id: deptId }, stuToken)).status);

  const add = await call('/directory/faculty', 'POST',
    { name: 'Zed Test Teacher', designation: 'Lecturer', department_id: deptId }, adminToken);
  console.log('4. Admin adds faculty (expect 201):', add.status, add.data);

  const list = await call('/directory/faculty', 'GET', null, stuToken);
  console.log('5. Student sees faculty (expect 200, 1+ items):', list.status, list.data.length);

  const found = await call('/directory/faculty?search=zed', 'GET', null, stuToken);
  console.log('6. Search "zed" (expect 1 item):', found.data.length);

  const filtered = await call('/directory/faculty?department_id=' + deptId, 'GET', null, stuToken);
  console.log('7. Filter by department (expect 1+ items):', filtered.data.length);

  console.log('8. Admin deletes it (expect 200):',
    (await call('/directory/faculty/' + add.data.id, 'DELETE', null, adminToken)).status);
})();