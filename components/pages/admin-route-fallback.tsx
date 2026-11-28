'use client';

import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { VStack } from '@astryxdesign/core/VStack';

export function AdminRouteFallback() {
  return (
    <VStack gap={6} padding={6} width="100%">
      <VStack gap={2}>
        <Skeleton width={220} height={28} radius={2} index={0} />
        <Skeleton width={340} height={16} radius={1} index={1} />
      </VStack>
      <Grid columns={{ minWidth: 160, max: 4 }} gap={4}>
        {[0, 1, 2, 3].map((idx) => (
          <Card key={idx} padding={6}>
            <VStack gap={2}>
              <Skeleton width={96} height={14} radius={1} index={idx} />
              <Skeleton width={64} height={28} radius={2} index={idx + 1} />
            </VStack>
          </Card>
        ))}
      </Grid>
      <Card padding={6}>
        <VStack gap={3} width="100%">
          <Skeleton width="100%" height={40} radius={2} index={0} />
          <Skeleton width="100%" height={40} radius={2} index={1} />
          <Skeleton width="100%" height={40} radius={2} index={2} />
        </VStack>
      </Card>
    </VStack>
  );
}
