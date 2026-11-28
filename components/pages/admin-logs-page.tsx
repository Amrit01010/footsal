'use client';

import { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import { getAuditLogs, type AuditLogRecord } from '../../src/lib/admin-server';
import { AdminShell } from './admin-shell';

type LogRow = Record<string, unknown> & AuditLogRecord;

const PAGE_LIMITS = [20, 50, 100, 1000] as const;

function getActionVariant(action: string) {
  if (action.includes('permanently_deleted') || action.includes('soft_deleted')) {
    return 'error' as const;
  }
  if (action.includes('restored')) {
    return 'success' as const;
  }
  if (action.includes('courts_updated') || action.includes('status_changed')) {
    return 'warning' as const;
  }
  return 'neutral' as const;
}

export interface AdminLogsPageProps {
  userEmail: string;
  initialLogs: AuditLogRecord[];
  initialTotalCount: number;
  initialLimit?: number;
}

export function AdminLogsPage({
  userEmail,
  initialLogs,
  initialTotalCount,
  initialLimit = 20,
}: AdminLogsPageProps) {
  const showToast = useToast();
  const [logs, setLogs] = useState<AuditLogRecord[]>(initialLogs);
  const [totalCount, setTotalCount] = useState(initialTotalCount);
  const [limit, setLimit] = useState(initialLimit);
  const [isLoading, setIsLoading] = useState(false);

  const handleLimitChange = async (nextLimit: number) => {
    if (nextLimit === limit) return;
    setIsLoading(true);
    try {
      const res = await getAuditLogs({ data: { limit: nextLimit } });
      setLogs(res.logs);
      setTotalCount(res.totalCount);
      setLimit(res.limit);
    } catch {
      showToast({
        body: 'Could not load activity logs.',
        type: 'error',
        uniqueID: 'logs-limit-error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const columns: TableColumn<LogRow>[] = [
    {
      key: 'created_at',
      header: 'Timestamp',
      renderCell: (row) => (
        <Text type="supporting" color="secondary">
          {new Date(row.created_at).toLocaleString()}
        </Text>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      renderCell: (row) => (
        <Badge variant={getActionVariant(row.action)} label={row.action} />
      ),
    },
    {
      key: 'actor_email',
      header: 'Actor',
      renderCell: (row) => (
        <Text type="body" weight="medium">
          {row.actor_email}
        </Text>
      ),
    },
    {
      key: 'details',
      header: 'Details',
      renderCell: (row) => <Text type="body">{row.details}</Text>,
    },
  ];

  return (
    <AdminShell
      userEmail={userEmail}
      activeSection="logs"
      title="Activity log"
      subtitle="Immutable record of sensitive actions retained for 2 days."
    >
      <Card padding={0} width="100%" className="fc-stat-card">
        <VStack isScrollable width="100%">
          <Table<LogRow>
            data={logs as LogRow[]}
            columns={columns}
            idKey="id"
            hasHover
            density="balanced"
            emptyState={
              <EmptyState
                title="No audit logs yet"
                description="Sensitive admin actions from the last 2 days will appear here."
                isCompact
              />
            }
          />
        </VStack>
      </Card>

      <HStack width="100%" hAlign="between" vAlign="center" wrap="wrap" gap={3}>
        <Text type="supporting" color="secondary">
          Showing {logs.length} of {totalCount}
        </Text>
        <HStack gap={1.5} vAlign="center">
          {PAGE_LIMITS.map((size) => (
            <Button
              key={size}
              size="sm"
              variant={limit === size ? 'primary' : 'secondary'}
              label={String(size)}
              isDisabled={isLoading}
              onClick={() => handleLimitChange(size)}
            />
          ))}
        </HStack>
      </HStack>
    </AdminShell>
  );
}
