require('dotenv').config();
const { Pool } = require('pg');
const { hashPassword } = require('../utils/hash');

async function seedAdmin() {
  const { DATABASE_URL, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } = process.env;
  if (!DATABASE_URL || !SEED_ADMIN_EMAIL || !SEED_ADMIN_PASSWORD) {
    throw new Error('DATABASE_URL, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required');
  }
  if (SEED_ADMIN_PASSWORD.length < 12) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
  }

  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    const passwordHash = await hashPassword(SEED_ADMIN_PASSWORD);
    const result = await pool.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'platform_admin')
       ON CONFLICT (email) DO NOTHING
       RETURNING id`,
      [process.env.SEED_ADMIN_NAME || 'Platform Admin', SEED_ADMIN_EMAIL.toLowerCase(), passwordHash]
    );
    console.log(result.rows.length ? 'Seeded local platform-admin account.' : 'Seed admin already exists; left unchanged.');
  } finally {
    await pool.end();
  }
}

seedAdmin().catch((error) => {
  console.error('Could not seed platform admin:', error);
  process.exit(1);
});
