'use client';

import { Suspense } from 'react';
import { Await } from '@tanstack/react-router';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Heading, Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { AdminShell } from './admin-shell';

export interface DashboardChartsData {
  courtBreakdown: Array<{
    court: string;
    confirmed: number;
    pending: number;
    hours: number;
  }>;
  hourlyTrend: Array<{
    hour: string;
    bookings: number;
  }>;
}

export interface AdminDashboardProps {
  userEmail: string;
  stats: {
    registeredUsers: number;
    activeCourts: number;
    todayBookings: number;
    confirmedBookings: number;
    pendingBookings: number;
  };
  chartsPromise: Promise<DashboardChartsData>;
}

function DashboardChartsSkeleton() {
  return (
    <VStack gap={4} width="100%">
      <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
        {[0, 1].map((idx) => (
          <Card key={idx} padding={6}>
            <VStack gap={4} width="100%">
              <VStack gap={1}>
                <Skeleton width={160} height={22} radius={2} index={idx} />
                <Skeleton width={240} height={14} radius={1} index={idx + 1} />
              </VStack>
              <Skeleton width="100%" height={240} radius={2} index={idx + 2} />
            </VStack>
          </Card>
        ))}
      </Grid>
      <Card padding={6}>
        <VStack gap={3} width="100%">
          <Skeleton width={180} height={22} radius={2} index={0} />
          <Skeleton width="100%" height={18} radius={1} index={1} />
          <Skeleton width="100%" height={18} radius={1} index={2} />
          <Skeleton width="100%" height={18} radius={1} index={3} />
        </VStack>
      </Card>
    </VStack>
  );
}

export function AdminDashboardPage({
  userEmail,
  stats,
  chartsPromise,
}: AdminDashboardProps) {
  const accentColor = 'var(--fc-primary)';
  const warningColor = 'var(--fc-pending)';
  const mutedTextColor = 'var(--fc-text-secondary)';
  const borderColor = 'var(--fc-border)';
  const tooltipStyle = {
    backgroundColor: 'var(--fc-surface)',
    borderColor: 'var(--fc-border)',
    borderRadius: '8px',
    color: 'var(--fc-text)',
    boxShadow: 'var(--fc-shadow)',
  };
  const tooltipLabelStyle = { color: 'var(--fc-text)', fontWeight: 600 };

  return (
    <AdminShell
      userEmail={userEmail}
      activeSection="dashboard"
      title="Dashboard"
      subtitle="Live overview of futsal courts, bookings, and peak hours."
    >
      <Grid columns={{ minWidth: 160, max: 4 }} gap={4}>
        <Card padding={6} className="fc-stat-card">
            <VStack gap={2}>
              <Text type="supporting" color="secondary">
                Total Bookings
              </Text>
              <Heading level={2}>{stats.todayBookings}</Heading>
            </VStack>
          </Card>

          <Card padding={6}>
            <VStack gap={2}>
              <HStack hAlign="between" vAlign="center">
                <Text type="supporting" color="secondary">
                  Confirmed
                </Text>
                <Badge variant="success" label={`${stats.pendingBookings} pending`} />
              </HStack>
              <Heading level={2}>{stats.confirmedBookings}</Heading>
            </VStack>
          </Card>

          <Card padding={6}>
            <VStack gap={2}>
              <Text type="supporting" color="secondary">
                Active Courts
              </Text>
              <Heading level={2}>{stats.activeCourts}</Heading>
            </VStack>
          </Card>

          <Card padding={6}>
            <VStack gap={2}>
              <Text type="supporting" color="secondary">
                Registered Users
              </Text>
              <Heading level={2}>{stats.registeredUsers}</Heading>
            </VStack>
          </Card>
        </Grid>

        <Suspense fallback={<DashboardChartsSkeleton />}>
          <Await promise={chartsPromise}>
            {({ courtBreakdown, hourlyTrend }) => (
              <VStack gap={4} width="100%">
                <Grid columns={{ minWidth: 280, max: 2 }} gap={4}>
                  <Card padding={6}>
                    <VStack gap={4} width="100%">
                      <VStack gap={0.5}>
                        <Heading level={3}>Bookings by Court</Heading>
                        <Text type="supporting" color="secondary">
                          Confirmed vs. pending bookings per active court
                        </Text>
                      </VStack>
                      <VStack width="100%" height={240}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={courtBreakdown}
                            margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                          >
                            <CartesianGrid
                              strokeDasharray="3 3"
                              vertical={false}
                              stroke={borderColor}
                            />
                            <XAxis
                              dataKey="court"
                              tick={{ fill: mutedTextColor, fontSize: 12 }}
                              axisLine={{ stroke: borderColor }}
                              tickLine={false}
                            />
                            <YAxis
                              allowDecimals={false}
                              tick={{ fill: mutedTextColor, fontSize: 12 }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              contentStyle={tooltipStyle}
                              labelStyle={tooltipLabelStyle}
                              cursor={{ fill: 'var(--fc-surface-hover)', opacity: 0.6 }}
                            />
                            <Bar
                              dataKey="confirmed"
                              name="Confirmed"
                              fill={accentColor}
                              radius={[4, 4, 0, 0]}
                            />
                            <Bar
                              dataKey="pending"
                              name="Pending"
                              fill={warningColor}
                              radius={[4, 4, 0, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </VStack>
                    </VStack>
                  </Card>

                  <Card padding={6}>
                    <VStack gap={4} width="100%">
                      <VStack gap={0.5}>
                        <Heading level={3}>Peak Booking Hours</Heading>
                        <Text type="supporting" color="secondary">
                          Active court occupancy from 6 AM to 9 PM
                        </Text>
                      </VStack>
                      <VStack width="100%" height={240}>
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart
                            data={hourlyTrend}
                            margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
                          >
                            <defs>
                              <linearGradient id="fcPeakGradient" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor={accentColor} stopOpacity={0.35} />
                                <stop offset="95%" stopColor={accentColor} stopOpacity={0.02} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              vertical={false}
                              stroke={borderColor}
                            />
                            <XAxis
                              dataKey="hour"
                              tick={{ fill: mutedTextColor, fontSize: 11 }}
                              axisLine={{ stroke: borderColor }}
                              tickLine={false}
                              interval={2}
                            />
                            <YAxis
                              allowDecimals={false}
                              tick={{ fill: mutedTextColor, fontSize: 12 }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              contentStyle={tooltipStyle}
                              labelStyle={tooltipLabelStyle}
                              cursor={{ stroke: borderColor, strokeWidth: 1 }}
                            />
                            <Area
                              type="monotone"
                              dataKey="bookings"
                              name="Courts Booked"
                              stroke={accentColor}
                              strokeWidth={2}
                              fill="url(#fcPeakGradient)"
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      </VStack>
                    </VStack>
                  </Card>
                </Grid>

                <Card padding={6}>
                  <VStack gap={4} width="100%">
                    <VStack gap={0.5}>
                      <Heading level={3}>Court Utilization</Heading>
                      <Text type="supporting" color="secondary">
                        Booked hours out of 16 daily operating hours (6 AM – 10 PM)
                      </Text>
                    </VStack>

                    <VStack gap={3} width="100%">
                      {courtBreakdown.map((item) => (
                        <ProgressBar
                          key={item.court}
                          label={item.court}
                          value={item.hours}
                          max={16}
                          hasValueLabel
                          formatValueLabel={(value, max) => `${value} / ${max} hrs`}
                          variant={item.hours > 0 ? 'accent' : 'neutral'}
                        />
                      ))}
                    </VStack>
                  </VStack>
                </Card>
              </VStack>
            )}
          </Await>
        </Suspense>
    </AdminShell>
  );
}
