
require('dotenv').config();

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

if (!process.env.SUPABASE_URL) {
  console.error('SUPABASE_URL is not set');
  process.exit(1);
}

if (!process.env.SUPABASE_ANON_KEY) {
  console.error('SUPABASE_ANON_KEY is not set');
  process.exit(1);
}

const app = require('./app');
const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Campus Barta API listening on port ${port}`);
});
