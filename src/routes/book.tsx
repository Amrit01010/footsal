import { createFileRoute } from '@tanstack/react-router';
import { PublicBookingPage } from '../../components/pages/public-booking-page';
import { getKathmanduNow } from '../lib/booking-helpers';
import { getPublicAvailability } from '../lib/public-booking-server';

export const Route = createFileRoute('/book')({
  validateSearch: (search: Record<string, unknown>): { hour?: string } => ({
    hour:
      typeof search.hour === 'string' || typeof search.hour === 'number'
        ? String(search.hour)
        : undefined,
  }),
  loader: async () => getPublicAvailability({ data: getKathmanduNow().todayIso }),
  component: BookRoute,
});

function BookRoute() {
  const data = Route.useLoaderData();
  const { hour } = Route.useSearch();
  return (
    <PublicBookingPage
      initialDate={data.date}
      initialPricing={data.pricing}
      initialCourts={data.courts}
      initialTakenSlots={data.takenSlots}
      initialBlockedSlots={data.blockedSlots}
      initialFullyBookedDatesByCourt={data.fullyBookedDatesByCourt}
      initialStartHour={hour}
    />
  );
}
