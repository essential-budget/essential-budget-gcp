#!/bin/bash

# Grant IAM user permissions on Cloud SQL database
# This grants the service account user full access to the database

set -euo pipefail

PROJECT_ID="your-firebase-app"
INSTANCE_ID="your-app-prod"
DATABASE_NAME="my-eb-app"
IAM_USER="your-firebase-app@appspot"

echo "Granting database permissions to IAM user: $IAM_USER"
echo ""

# Create a temporary SQL file
TEMP_SQL=$(mktemp)
cat > "$TEMP_SQL" << 'EOF'
-- Grant all necessary permissions to the IAM service account user

-- Grant connection to database
GRANT CONNECT ON DATABASE "my-eb-app" TO "your-firebase-app@appspot";

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "your-firebase-app@appspot";

-- Grant all privileges on all tables
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";

-- Grant all privileges on all sequences
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";

-- Grant all privileges on all functions
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";

-- Set default privileges for future objects
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON FUNCTIONS TO "your-firebase-app@appspot";
EOF

echo "SQL script created at: $TEMP_SQL"
echo "Contents:"
cat "$TEMP_SQL"
echo ""
echo "========================"
echo ""
echo "To run this, execute:"
echo ""
echo "  psql -h /Applications/Postgres.app/Contents/Versions/17/var-17 -U postgres -d $DATABASE_NAME -f $TEMP_SQL"
echo ""
echo "Or connect via your local Postgres and run:"
echo "  \\i $TEMP_SQL"
echo ""
echo "The IAM user will then have full permissions on the database."
echo ""
echo "Temporary SQL file location: $TEMP_SQL"
