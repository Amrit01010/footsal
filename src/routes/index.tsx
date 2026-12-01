import { createFileRoute } from '@tanstack/react-router';
import { LandingPage } from '../../components/pages/landing-page';
import { END_HOUR, START_HOUR, getKathmanduNow } from '../lib/booking-helpers';
import { getPublicAvailability } from '../lib/public-booking-server';

const FALLBACK_HOURS = [14, 16, 19, 20, 21];

export const Route = createFileRoute('/')({
  loader: async () => {
    try {
      const { todayIso, currentHour } = getKathmanduNow();
      const avail = await getPublicAvailability({ data: todayIso });
      const courts = avail.courts.length > 0 ? avail.courts : ['Court 1'];
      const openHours: number[] = [];

      for (let hour = START_HOUR; hour < END_HOUR; hour++) {
        if (hour <= currentHour) continue;
        const hasOpenCourt = courts.some((court) => {
          const isBlocked = avail.blockedSlots.some(
            (b) => b.court_name === court && hour >= b.start_hour && hour < b.end_hour,
          );
          const isTaken = avail.takenSlots.some(
            (s) => s.court_name === court && hour >= s.start_hour && hour < s.end_hour,
          );
          return !isBlocked && !isTaken;
        });
        if (hasOpenCourt) {
          openHours.push(hour);
        }
      }

      const preferred = openHours.filter((h) => h >= 14);
      const selected = (preferred.length >= 5 ? preferred : openHours).slice(0, 5);
      return {
        openHours: selected.length > 0 ? selected : FALLBACK_HOURS,
      };
    } catch {
      return { openHours: FALLBACK_HOURS };
    }
  },
  component: IndexRoute,
});

function IndexRoute() {
  const { openHours } = Route.useLoaderData();
  return <LandingPage openHours={openHours} />;
}
