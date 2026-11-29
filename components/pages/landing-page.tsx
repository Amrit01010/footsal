'use client';

import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Theme } from '@astryxdesign/core/theme';
import { VStack } from '@astryxdesign/core/VStack';
import heroPlayerImg from '../../src/assets/hero-player.webp';
import { defaultThemeSlug, themes } from '../../src/astryx-themes';

const DEFAULT_OPEN_HOURS = [14, 16, 19, 20, 21];

function formatSlot(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export interface LandingPageProps {
  openHours?: number[];
}

export function LandingPage({ openHours }: LandingPageProps) {
  const slots = openHours && openHours.length > 0 ? openHours : DEFAULT_OPEN_HOURS;
  const [selectedHour, setSelectedHour] = useState<number>(() =>
    slots.includes(19) ? 19 : slots[0],
  );

  return (
    <Theme theme={themes[defaultThemeSlug]} mode="dark">
      <VStack
        as="main"
        minHeight="100dvh"
        width="100%"
        vAlign="between"
        className="relative isolate overflow-hidden bg-neutral-950 text-stone-100"
      >
      <picture className="pointer-events-none absolute inset-0 -z-20 h-full w-full">
        <img
          src={heroPlayerImg}
          alt="Futsal player kicking a ball on turf"
          decoding="async"
          fetchPriority="high"
          className="h-full w-full object-cover object-right"
        />
      </picture>
      <VStack
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-neutral-950 via-neutral-950/75 via-45% to-transparent"
      />
      <VStack
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-neutral-950/90 via-transparent to-neutral-950/50"
      />

      <HStack
        as="header"
        width="100%"
        hAlign="between"
        vAlign="center"
        paddingInline={8}
        paddingBlock={6}
      >
        <Link
          href="/"
          color="inherit"
          weight="bold"
          size="lg"
          className="tracking-widest"
        >
          FC
        </Link>
        <Button
          label="Log in"
          href="/login"
          variant="secondary"
          size="md"
          className="border-white/15 bg-neutral-900/90 text-stone-100 hover:bg-neutral-800"
        />
      </HStack>

      <VStack
        as="section"
        gap={5}
        hAlign="start"
        paddingInline={8}
        paddingBlock={10}
        maxWidth={680}
      >
        <Heading
          level={1}
          type="display-1"
          weight="bold"
          color="inherit"
          className="text-7xl font-black uppercase leading-[0.88] tracking-tight sm:text-8xl lg:text-9xl"
        >
          Let’s
          <br />
          go
          <Text as="span" type="inherit" weight="bold" className="text-orange-600">
            !
          </Text>
        </Heading>
        <Text
          type="large"
          weight="medium"
          color="inherit"
          className="text-sm uppercase tracking-[0.28em] text-stone-300 sm:text-base"
        >
          Football Club
        </Text>
        <Button
          label="Book a court"
          href="/book"
          variant="primary"
          size="lg"
          className="mt-2 px-6"
        />
      </VStack>

      <HStack
        as="footer"
        width="100%"
        hAlign="between"
        vAlign="center"
        wrap="wrap"
        gap={4}
        paddingInline={8}
        paddingBlock={5}
        className="border-t border-white/10 bg-neutral-950/85 backdrop-blur-sm"
      >
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Text type="supporting" color="inherit" className="text-neutral-400">
            Open today
          </Text>
          <HStack gap={2} vAlign="center" wrap="wrap">
            {slots.map((hour) => {
              const isSelected = hour === selectedHour;
              return (
                <Button
                  key={hour}
                  label={formatSlot(hour)}
                  variant="secondary"
                  size="sm"
                  onClick={() => setSelectedHour(hour)}
                  className={
                    isSelected
                      ? 'border-emerald-400/70 bg-emerald-950/70 text-emerald-100 hover:bg-emerald-900/70'
                      : 'border-white/15 bg-white/5 text-stone-200 hover:border-white/30 hover:bg-white/10'
                  }
                />
              );
            })}
          </HStack>
        </HStack>

        <Link
          href={`/book?hour=${selectedHour}`}
          color="inherit"
          weight="medium"
          className="border-b-2 border-orange-600 pb-0.5 text-sm text-stone-100 hover:text-white"
        >
          {`Book ${formatSlot(selectedHour)}`}
        </Link>
      </HStack>
      </VStack>
    </Theme>
  );
}
