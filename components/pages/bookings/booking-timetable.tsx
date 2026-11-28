'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { HStack } from '@astryxdesign/core/HStack';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type {
  BlockedSlotRecord,
  BookingRecord,
} from '../../../src/lib/admin-server';
import { formatHourRange } from '../../../src/lib/booking-helpers';

interface BookingTimetableProps {
  hours: number[];
  courts: string[];
  bookings: BookingRecord[];
  matchingBookingIds?: ReadonlySet<BookingRecord['id']>;
  blockedSlots: BlockedSlotRecord[];
  isToday?: boolean;
  onSelectBooking: (booking: BookingRecord) => void;
  onSelectAvailableSlot: (court: string, hour: number) => void;
}

function getNowHourMinute(): { hour: number; minute: number; label: string } {
  const now = new Date();
  const hour = now.getHours();
  const minute = now.getMinutes();
  const period = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const label = `${h12}:${String(minute).padStart(2, '0')} ${period}`;
  return { hour, minute, label };
}

export const BookingTimetable = memo(function BookingTimetable({
  hours,
  courts,
  bookings,
  matchingBookingIds,
  blockedSlots,
  isToday = false,
  onSelectBooking,
  onSelectAvailableSlot,
}: BookingTimetableProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [nowState, setNowState] = useState(getNowHourMinute);

  useEffect(() => {
    if (!isToday) return;
    setNowState(getNowHourMinute());
    const interval = window.setInterval(() => {
      setNowState(getNowHourMinute());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [isToday]);

  const slotIndex = useMemo(() => {
    const blockedMap = new Map<string, BlockedSlotRecord>();
    for (const b of blockedSlots) {
      for (let h = b.start_hour; h < b.end_hour; h++) {
        blockedMap.set(`${b.court_name}:${h}`, b);
      }
    }

    const bookingMap = new Map<string, BookingRecord>();
    for (const b of bookings) {
      for (let h = b.start_hour; h < b.end_hour; h++) {
        bookingMap.set(`${b.court_name}:${h}`, b);
      }
    }

    return { blockedMap, bookingMap };
  }, [blockedSlots, bookings]);

  const activeHourInRange = useMemo(
    () => isToday && hours.includes(nowState.hour),
    [isToday, hours, nowState.hour],
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const updateLinePosition = () => {
      if (!activeHourInRange) {
        el.style.setProperty('--fc-now-visible', '0');
        return;
      }
      const row = el.querySelector('.fc-row-current') as HTMLElement | null;
      if (!row) {
        el.style.setProperty('--fc-now-visible', '0');
        return;
      }
      const progress = nowState.minute / 60;
      const top = row.offsetTop + row.offsetHeight * progress;
      el.style.setProperty('--fc-now-top', `${top}px`);
      el.style.setProperty('--fc-now-visible', '1');
    };

    updateLinePosition();
    const observer = new ResizeObserver(updateLinePosition);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeHourInRange, nowState.hour, nowState.minute, courts, hours]);

  return (
    <VStack gap={3} width="100%">
      <HStack gap={4} wrap="wrap" vAlign="center">
        <HStack gap={1.5} vAlign="center">
          <VStack className="fc-legend-swatch fc-legend-confirmed" />
          <Text type="supporting" color="secondary">
            Confirmed
          </Text>
        </HStack>
        <HStack gap={1.5} vAlign="center">
          <VStack className="fc-legend-swatch fc-legend-pending" />
          <Text type="supporting" color="secondary">
            Pending
          </Text>
        </HStack>
        <HStack gap={1.5} vAlign="center">
          <VStack className="fc-legend-swatch fc-legend-blocked" />
          <Text type="supporting" color="secondary">
            Blocked
          </Text>
        </HStack>
        <HStack gap={1.5} vAlign="center">
          <VStack className="fc-legend-swatch fc-legend-available" />
          <Text type="supporting" color="secondary">
            Available (click to book)
          </Text>
        </HStack>
      </HStack>

      <Card padding={0} width="100%" className="fc-stat-card">
        <VStack isScrollable width="100%" ref={wrapRef} className="fc-timetable-wrap">
          <VStack aria-hidden="true" className="fc-now-line" />
          <Table density="spacious" dividers="grid">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Time</TableHeaderCell>
                {courts.map((court) => (
                  <TableHeaderCell key={court}>{court}</TableHeaderCell>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {hours.map((hour) => {
                const isCurrentHour = isToday && hour === nowState.hour;
                return (
                  <TableRow
                    key={hour}
                    className={isCurrentHour ? 'fc-row-current' : undefined}
                  >
                    <TableCell>
                      <HStack gap={2} vAlign="center">
                        <Text type="supporting" color="secondary">
                          {formatHourRange(hour, hour + 1)}
                        </Text>
                        {isCurrentHour && (
                          <Badge variant="error" label={nowState.label} />
                        )}
                      </HStack>
                    </TableCell>
                    {courts.map((court) => {
                      const key = `${court}:${hour}`;
                      const blocked = slotIndex.blockedMap.get(key);
                      if (blocked) {
                        return (
                          <TableCell key={court} className="fc-slot-blocked">
                            <Badge
                              variant="error"
                              label={`Blocked: ${blocked.reason}`}
                            />
                          </TableCell>
                        );
                      }

                      const booking = slotIndex.bookingMap.get(key);
                      if (!booking) {
                        if (!isToday) {
                          return (
                            <TableCell key={court} className="fc-slot-readonly">
                              <Text type="supporting" color="disabled">
                                Not bookable
                              </Text>
                            </TableCell>
                          );
                        }
                        return (
                          <TableCell
                            key={court}
                            className="fc-slot-available"
                            onClick={() => onSelectAvailableSlot(court, hour)}
                          >
                            <Text type="supporting" color="disabled">
                              Available
                            </Text>
                          </TableCell>
                        );
                      }

                      if (
                        matchingBookingIds &&
                        !matchingBookingIds.has(booking.id)
                      ) {
                        return (
                          <TableCell key={court}>
                            <Text type="supporting" color="disabled">
                              Booked
                            </Text>
                          </TableCell>
                        );
                      }

                      const slotClass =
                        booking.status === 'confirmed'
                          ? 'fc-slot-confirmed'
                          : 'fc-slot-pending';

                      if (booking.start_hour !== hour) {
                        return (
                          <TableCell
                            key={court}
                            className={slotClass}
                            onClick={() => onSelectBooking(booking)}
                          >
                            <Text type="supporting" color="secondary">
                              {booking.customer_name} (cont.)
                            </Text>
                          </TableCell>
                        );
                      }

                      return (
                        <TableCell
                          key={court}
                          className={slotClass}
                          onClick={() => onSelectBooking(booking)}
                        >
                          <Text type="body" weight="medium">
                            {booking.customer_name} (
                            {formatHourRange(booking.start_hour, booking.end_hour)})
                          </Text>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </VStack>
      </Card>
    </VStack>
  );
});
