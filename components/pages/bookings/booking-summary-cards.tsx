'use client';

import { memo } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';

export interface CashSummary {
  cash: number;
  fonepay: number;
  bank: number;
  totalCollected: number;
  due: number;
}

interface BookingSummaryCardsProps {
  cashSummary: CashSummary;
}

export const BookingSummaryCards = memo(function BookingSummaryCards({
  cashSummary,
}: BookingSummaryCardsProps) {
  const items = [
    {
      label: 'Total collected',
      value: `NPR ${cashSummary.totalCollected}`,
      isDue: false,
    },
    { label: 'Cash', value: `NPR ${cashSummary.cash}`, isDue: false },
    { label: 'Fonepay', value: `NPR ${cashSummary.fonepay}`, isDue: false },
    { label: 'Bank', value: `NPR ${cashSummary.bank}`, isDue: false },
    {
      label: 'Due / unpaid',
      value: `NPR ${cashSummary.due}`,
      isDue: cashSummary.due > 0,
    },
  ];

  return (
    <Grid columns={{ minWidth: 150, max: 5 }} gap={3}>
      {items.map((item) => (
        <Card key={item.label} padding={4} className="fc-stat-card">
          <VStack gap={1}>
            <Text type="supporting" color="secondary">
              {item.label}
            </Text>
            <Text
              type="large"
              weight="bold"
              className={item.isDue ? 'fc-due-value' : undefined}
            >
              {item.value}
            </Text>
          </VStack>
        </Card>
      ))}
    </Grid>
  );
});
