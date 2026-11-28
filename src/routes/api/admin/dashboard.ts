import { createFileRoute } from '@tanstack/react-router';
import {
  getAdminDashboardCharts,
  getAdminDashboardData,
} from '../../../lib/admin-server';

export const Route = createFileRoute('/api/admin/dashboard')({
  server: {
    handlers: {
      GET: async () => {
        try {
          const [summary, charts] = await Promise.all([
            getAdminDashboardData(),
            getAdminDashboardCharts(),
          ]);
          return Response.json({
            user: summary.user,
            stats: summary.stats,
            courtBreakdown: charts.courtBreakdown,
            hourlyTrend: charts.hourlyTrend,
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Failed to load dashboard.';
          const status = message === 'Unauthorized' ? 401 : 500;
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
