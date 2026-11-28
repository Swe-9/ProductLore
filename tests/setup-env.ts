import { inject } from 'vitest'

// Point every test worker at the database started by global-setup.
process.env.DATABASE_URL = inject('databaseUrl')
