# Firebase Cloud Functions

This directory contains Firebase Cloud Functions for the Easy Budget application.

## Functions

### scheduledBudgetCleanup

**Purpose**: Automatically deletes budgets marked for deletion (where `x: true`) every hour.

**Schedule**: Runs every hour at minute 0 (e.g., 1:00 AM, 2:00 AM, 3:00 AM, etc.)

**Functionality**:
- Queries all users in the Firestore database
- For each user, finds budgets where `x === true` (marked for deletion)
- Uses Firebase Admin SDK's `recursiveDelete()` to remove:
  - The budget document
  - ALL subcollections (accounts, categories, items, changes, history)
  - Any nested subcollections at any depth
- Comprehensive logging for audit purposes
- Error handling to continue processing other budgets if one fails

**Configuration**:
- **Memory**: 1GiB
- **Timeout**: 9 minutes
- **Region**: us-central1

## Development

### Prerequisites
- Node.js 18+ (function runs on Node 18 runtime)
- Firebase CLI tools
- Firebase project with admin privileges

### Local Development

1. **Install dependencies**:
   ```bash
   cd functions
   npm install
   ```

2. **Build TypeScript**:
   ```bash
   npm run build
   ```

3. **Run locally with emulator**:
   ```bash
   # From project root
   firebase emulators:start --only functions
   ```

4. **Test function**:
   The function will be available at `http://127.0.0.1:5001` when running the emulator.

### Deployment

1. **Build and deploy**:
   ```bash
   # From project root
   firebase deploy --only functions
   ```

2. **Deploy specific function**:
   ```bash
   firebase deploy --only functions:scheduledBudgetCleanup
   ```

3. **View logs**:
   ```bash
   firebase functions:log --only scheduledBudgetCleanup
   ```

## Monitoring

### Logs
Function execution logs include:
- Number of users processed
- Budgets found and deleted
- Execution time
- Any errors encountered

### Cloud Scheduler
The function automatically creates a Cloud Scheduler job when deployed. You can monitor it in the Google Cloud Console under Cloud Scheduler.

### Alerts
Consider setting up alerts for:
- Function execution failures
- Unusual execution times
- High error rates

## Security

The function uses Firebase Admin SDK with full database privileges. It's configured to:
- Only process budgets explicitly marked for deletion (`x: true`)
- Log all operations for audit purposes
- Handle errors gracefully without affecting other data

## Cost Considerations

- Function execution: ~1-2 minutes per run (depending on data volume)
- Firestore operations: Read costs for querying + Delete costs for cleanup
- Cloud Scheduler: Minimal cost for hourly executions

## Troubleshooting

### Common Issues

1. **Function timeout**: Increase timeout or optimize batch processing
2. **Memory issues**: Increase memory allocation in function configuration
3. **Permission errors**: Verify Firebase Admin SDK permissions
4. **Incomplete deletions**: Check logs for specific error messages

### Debugging

1. **View function logs**:
   ```bash
   firebase functions:log --only scheduledBudgetCleanup --limit 50
   ```

2. **Test locally**:
   ```bash
   firebase emulators:start --only functions,firestore
   ```

3. **Manual trigger** (for testing):
   Use the Firebase Console to manually trigger the function.