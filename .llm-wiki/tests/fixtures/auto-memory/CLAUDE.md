# Project Rules

Always use TypeScript strict mode. Error handling must use Result types.

## Database

Use PostgreSQL for all persistence. Never use SQLite in production.
Connection pooling is required for all database adapters.
