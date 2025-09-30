# Admin Dashboard

A comprehensive admin dashboard for managing the Budget Tracker application, built with React, Ionic 8, and TypeScript.

## Features

### 📊 Dashboard Overview

- User metrics (total, active, new users)
- AI usage tracking and cost analysis
- System health monitoring
- Feedback sentiment analysis
- Market intelligence insights
- Subscription revenue tracking

### 👥 User Management

- Browse and search users
- View detailed user profiles
- Monitor user activity and AI usage
- Track subscription status

### 🤖 AI Analytics

- Token usage tracking
- Cost breakdowns by model and endpoint
- Usage trends and projections
- Error rate monitoring

### 💬 Feedback Management

- AI-powered feedback analysis
- Sentiment scoring and categorization
- Feature request tracking
- Bug report aggregation

### 🔍 Market Intelligence

- YouTube content analysis
- Competitor mention tracking
- Pain point identification
- Emerging trend detection
- Weekly intelligence summaries

### 🔒 Security

- Google authentication with admin whitelist
- Audit logging for all admin actions
- Role-based access control

## Setup

### Prerequisites

- Bun runtime
- Firebase project (same as mobile app)
- PostgreSQL database
- Admin email whitelist

### Environment Variables

Create a `.env` file in the admin app directory:

```env
# Firebase Configuration (use same as mobile app)
VITE_FIREBASE_API_KEY=your-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-auth-domain
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-storage-bucket
VITE_FIREBASE_MESSAGING_SENDER_ID=your-sender-id
VITE_FIREBASE_APP_ID=your-app-id

# Admin Configuration
VITE_ADMIN_EMAILS=admin1@example.com,admin2@example.com

# Backend API
VITE_API_URL=http://localhost:8100
```

### Backend Configuration

Add to backend `.env`:

```env
# Admin emails (comma-separated)
ADMIN_EMAILS=admin1@example.com,admin2@example.com

# Optional: For enhanced features
OPENAI_API_KEY=your-openai-key
ADMIN_YOUTUBE_API_KEY=your-youtube-key
```

### Database Setup

Run the admin features migration:

```bash
cd apps/backend
bun run migrate
```

This creates tables for:

- Feedback collection and analysis
- Market intelligence sources and content
- Weekly intelligence summaries
- Admin audit logging

## Development

### Install Dependencies

```bash
bun install
```

### Start Development Server

```bash
bun dev
```

The admin app will be available at `http://localhost:3001`

### Build for Production

```bash
bun run build
```

## Architecture

### Frontend Stack

- **React 18.2** - UI framework
- **Ionic 8** - UI components and styling
- **TypeScript 5.8** - Type safety
- **Recharts** - Data visualization
- **AG-Grid** - Advanced data tables
- **SASS** - Styling (no Tailwind)
- **Vite** - Build tool

### Backend APIs

All admin APIs are protected by authentication and admin email whitelist:

- `/api/admin/dashboard/*` - Dashboard metrics
- `/api/admin/users/*` - User management
- `/api/admin/feedback/*` - Feedback analysis
- `/api/admin/intelligence/*` - Market intelligence

### Security Model

1. **Authentication**: Firebase Auth with Google Sign-In
2. **Authorization**: Email whitelist check (VITE_ADMIN_EMAILS)
3. **Backend Protection**: Admin middleware validates email on every request
4. **Audit Logging**: All admin actions logged to database

## Usage

### Adding Admin Users

1. Add email to frontend `.env`:

   ```env
   VITE_ADMIN_EMAILS=existing@example.com,newadmin@example.com
   ```

2. Add email to backend `.env`:

   ```env
   ADMIN_EMAILS=existing@example.com,newadmin@example.com
   ```

3. Restart both frontend and backend services

### Dashboard Navigation

- **Dashboard**: Main overview with key metrics
- **AI Analytics**: Detailed AI usage and costs
- **Users**: User management and analytics
- **Feedback**: User feedback analysis
- **Market Intelligence**: Competitor and market insights
- **System**: Performance and error monitoring

### Market Intelligence Setup

1. Add content sources:
   - YouTube channels
   - Reddit communities
   - Blogs and websites

2. Configure collection schedule

3. View weekly summaries with:
   - Top pain points
   - Feature requests
   - Competitor mentions
   - Emerging trends

## Deployment

### Frontend Deployment

1. Build the admin app:

   ```bash
   bun run build:production
   ```

2. Deploy to your hosting service (Firebase Hosting, Vercel, etc.)

### Backend Requirements

Ensure backend is deployed with:

- Admin routes registered
- Database migrations applied
- Environment variables configured
- Admin middleware enabled

## Monitoring

### Key Metrics to Track

- **User Growth**: New vs. active users
- **AI Costs**: Monthly token usage and costs
- **System Health**: Error rates and response times
- **Feedback Sentiment**: Average rating trends
- **Market Intelligence**: New insights per week

### Alerts to Configure

- High AI usage/costs
- System error rate spikes
- Critical feedback submissions
- Important market intelligence findings

## Troubleshooting

### Common Issues

1. **Access Denied Error**
   - Verify email is in ADMIN_EMAILS
   - Check both frontend and backend configs
   - Ensure email case matches exactly

2. **API Connection Failed**
   - Verify VITE_API_URL is correct
   - Check CORS configuration
   - Ensure backend is running

3. **Missing Data**
   - Run database migrations
   - Check PostgreSQL connection
   - Verify API permissions

### Debug Mode

Enable debug logging:

```typescript
// In main.tsx
console.log('Admin emails:', import.meta.env.VITE_ADMIN_EMAILS);
console.log('API URL:', import.meta.env.VITE_API_URL);
```

## Contributing

### Development Workflow

1. Create feature branch
2. Implement changes
3. Test admin functionality
4. Update documentation
5. Submit pull request

### Code Standards

- Use TypeScript strict mode
- Follow existing patterns
- Use Ionic components
- SASS only (no Tailwind)
- Comprehensive error handling

## Support

For issues or questions:

- Check mobile app documentation
- Review backend API docs
- Contact development team

## License

Same as main application
