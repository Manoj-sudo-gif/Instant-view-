import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export type DailySmilePortal = 'stock' | 'sales';

interface DailySmileProps {
  portal: DailySmilePortal | null;
}

interface SmileMessage {
  text: string;
  emoji: string;
}

interface StoredSmileRecord {
  date: string;
  index: number;
}

interface ActiveSmileSession {
  date: string;
  message: SmileMessage;
  index: number;
  startedAt: number;
  dismissed: boolean;
}

interface BroadcastPayload {
  type: 'seen' | 'dismiss';
  portal: DailySmilePortal;
  date: string;
  index?: number;
}

const AUTO_CLOSE_MS = 10000;
const CHANNEL_NAME = 'gm_fashions_daily_smile_channel';

const STORAGE_KEYS: Record<DailySmilePortal, string> = {
  stock: 'gm_fashions_daily_smile_stock',
  sales: 'gm_fashions_daily_smile_sales',
};

const PORTAL_META: Record<
  DailySmilePortal,
  {
    label: string;
    cardBg: string;
    cardGlow: string;
    cardBorder: string;
    kickerText: string;
    portalText: string;
    haloBg: string;
    orbGradient: string;
    orbShadow: string;
    countdownBg: string;
    countdownTrack: string;
    heartColor: string;
    starColor: string;
    sparkleColor: string;
    closeBtn: string;
  }
> = {
  stock: {
    label: 'Stock Report',
    cardBg: 'bg-gradient-to-br from-[#fff8fc] via-[#f5f3ff] to-[#eef7ff]',
    cardGlow: 'shadow-[0_24px_65px_-18px_rgba(99,102,241,0.42),0_0_0_1px_rgba(255,255,255,0.85)]',
    cardBorder: 'border border-indigo-200/70',
    kickerText: 'text-indigo-500/90',
    portalText: 'text-violet-600/80',
    haloBg: 'bg-[radial-gradient(circle,rgba(167,139,250,0.45)_0%,rgba(244,114,182,0.22)_48%,transparent_72%)]',
    orbGradient: 'bg-[radial-gradient(circle_at_30%_26%,#fffef0_0%,#fde68a_34%,#fbcfe8_68%,#c4b5fd_100%)]',
    orbShadow: 'shadow-[0_18px_36px_-10px_rgba(99,102,241,0.42),inset_0_-10px_18px_rgba(139,92,246,0.28),inset_0_8px_14px_rgba(255,255,255,0.92)]',
    countdownBg: 'bg-gradient-to-r from-indigo-400 via-fuchsia-400 to-rose-400',
    countdownTrack: 'bg-indigo-100/80',
    heartColor: 'text-rose-400',
    starColor: 'text-amber-400',
    sparkleColor: 'text-violet-400',
    closeBtn: 'text-slate-400 hover:text-indigo-700 hover:bg-indigo-100/70',
  },
  sales: {
    label: 'Sales Report',
    cardBg: 'bg-gradient-to-br from-[#f2fff9] via-[#fffdf3] to-[#fff4ec]',
    cardGlow: 'shadow-[0_24px_65px_-18px_rgba(16,185,129,0.36),0_0_0_1px_rgba(255,255,255,0.85)]',
    cardBorder: 'border border-emerald-200/75',
    kickerText: 'text-emerald-600/90',
    portalText: 'text-teal-700/80',
    haloBg: 'bg-[radial-gradient(circle,rgba(52,211,153,0.42)_0%,rgba(251,191,36,0.24)_48%,transparent_72%)]',
    orbGradient: 'bg-[radial-gradient(circle_at_30%_26%,#fffef2_0%,#fef08a_35%,#a7f3d0_70%,#fed7aa_100%)]',
    orbShadow: 'shadow-[0_18px_36px_-10px_rgba(16,185,129,0.36),inset_0_-10px_18px_rgba(16,185,129,0.22),inset_0_8px_14px_rgba(255,255,255,0.94)]',
    countdownBg: 'bg-gradient-to-r from-emerald-400 via-teal-400 to-amber-400',
    countdownTrack: 'bg-emerald-100/80',
    heartColor: 'text-pink-400',
    starColor: 'text-amber-400',
    sparkleColor: 'text-emerald-400',
    closeBtn: 'text-slate-400 hover:text-emerald-700 hover:bg-emerald-100/70',
  },
};

const DAILY_SMILE_MESSAGES: SmileMessage[] = [
  { text: 'Innaiku oru smile-oda start pannunga! 😊', emoji: '😊' },
  { text: 'Ungalaala mudiyum! Just start pannunga! 💪', emoji: '💪' },
  { text: 'Nethu vida innaiku better-ah iruppom! 🚀', emoji: '🚀' },
  { text: 'Happy mind, Happy work, Happy life! ❤️', emoji: '❤️' },
  { text: 'Tension-ah konjam side-la vechutu smile pannunga! 😁', emoji: '😁' },
  { text: 'Small steps lead to big success! 🌱', emoji: '🌱' },
  { text: 'Namma team, namma strength! 🤝', emoji: '🤝' },
  { text: 'Innaiku ungalukku oru beautiful day! ☀️', emoji: '☀️' },
  { text: 'Mistakes-la irundhu learn pannunga, grow aagunga! 🌻', emoji: '🌻' },
  { text: 'Positive vibes mattum spread pannunga! ✨', emoji: '✨' },
  { text: 'Ungaloda effort kandippa oru naal success aagum! 🏆', emoji: '🏆' },
  { text: 'Work-ah enjoy pannunga, day-ah celebrate pannunga! 🎉', emoji: '🎉' },
  { text: 'Keep smiling, keep shining! 🌟', emoji: '🌟' },
  { text: 'Innaiku oru new opportunity. Use it wisely! 💡', emoji: '💡' },
  { text: 'Coffee + Smile + Confidence = Super Day! ☕', emoji: '☕' },
  { text: 'Oru nalla thought-oda day-ah start pannunga! 🌈', emoji: '🌈' },
  { text: 'Be happy, be kind, be awesome! 😍', emoji: '😍' },
  { text: 'Ungaloda positive attitude dhaan unga power! 🔥', emoji: '🔥' },
  { text: 'Together work pannuvom, together grow aaguvom! 🤝', emoji: '🤝' },
  { text: 'Innaiku ungaloda best version-ah irunga! 💯', emoji: '💯' },
  { text: 'Smile is free! Adha share panna marandhudatheenga! 😁', emoji: '😁' },
  { text: 'Every day is a fresh beginning! 🌅', emoji: '🌅' },
  { text: 'Nambikkai-oda start pannunga, confidence-oda finish pannunga! 💪', emoji: '💪' },
  { text: 'Be the reason someone smiles today! 😊', emoji: '😊' },
  { text: 'Have a great day! Namma best-ah kuduppom! ❤️', emoji: '❤️' },
];

// Module-level guards survive React StrictMode double-mounts and private browsing storage failures
const activeSessions = new Map<DailySmilePortal, ActiveSmileSession>();
const memorySeenRecords = new Map<DailySmilePortal, StoredSmileRecord>();

function getIstDateString(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    // Manual UTC+05:30 fallback if Intl timezone formatting fails
    const istMs = Date.now() + 330 * 60 * 1000;
    return new Date(istMs).toISOString().slice(0, 10);
  }
}

function getIstGreeting(): string {
  let hour: number;
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hour12: false,
    }).format(new Date());
    hour = parseInt(formatted, 10);
    if (Number.isNaN(hour)) {
      throw new Error('Invalid hour');
    }
    if (hour === 24) hour = 0;
  } catch {
    const istMs = Date.now() + 330 * 60 * 1000;
    hour = new Date(istMs).getUTCHours();
  }

  if (hour >= 5 && hour < 12) return 'Good Morning';
  if (hour >= 12 && hour < 17) return 'Good Afternoon';
  if (hour >= 17 && hour < 21) return 'Good Evening';
  return 'Good Night';
}

function readStoredRecord(portal: DailySmilePortal): StoredSmileRecord | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[portal]);
    if (!raw) return memorySeenRecords.get(portal) || null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return { date: raw, index: -1 };
    }
    const parsed = JSON.parse(raw) as Partial<StoredSmileRecord>;
    if (parsed && typeof parsed.date === 'string') {
      return {
        date: parsed.date,
        index: typeof parsed.index === 'number' ? parsed.index : -1,
      };
    }
  } catch {
    // Graceful fallback when localStorage is unavailable (e.g. private browsing)
  }
  return memorySeenRecords.get(portal) || null;
}

function writeStoredRecord(portal: DailySmilePortal, record: StoredSmileRecord): void {
  memorySeenRecords.set(portal, record);
  try {
    window.localStorage.setItem(STORAGE_KEYS[portal], JSON.stringify(record));
  } catch {
    // Ignore storage quota or private-mode errors safely
  }
}

function pickRandomMessageIndex(excludeIndex: number): number {
  const count = DAILY_SMILE_MESSAGES.length;
  if (count <= 1) return 0;
  let idx = Math.floor(Math.random() * count);
  if (idx === excludeIndex) {
    idx = (idx + 1 + Math.floor(Math.random() * (count - 1))) % count;
  }
  return idx;
}

function postBroadcast(payload: BroadcastPayload): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.postMessage(payload);
    ch.close();
  } catch {
    // Ignore if BroadcastChannel is blocked
  }
}

export function DailySmile({ portal }: DailySmileProps) {
  const [visiblePortal, setVisiblePortal] = useState<DailySmilePortal | null>(null);
  const [activeMessage, setActiveMessage] = useState<SmileMessage | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearAutoCloseTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(
    (targetPortal: DailySmilePortal, broadcast = true) => {
      clearAutoCloseTimer();
      const today = getIstDateString();
      const session = activeSessions.get(targetPortal);
      if (session) {
        session.dismissed = true;
      }
      setVisiblePortal((curr) => (curr === targetPortal ? null : curr));
      setActiveMessage((curr) => (curr ? null : curr));
      if (broadcast) {
        postBroadcast({ type: 'dismiss', portal: targetPortal, date: today });
      }
    },
    [clearAutoCloseTimer]
  );

  // Trigger Daily Smile ONLY when user opens Stock Report ('stock') or Sales Report ('sales')
  useEffect(() => {
    clearAutoCloseTimer();

    if (!portal) {
      // Navigating back to Home closes any currently showing smile for the day
      activeSessions.forEach((session) => {
        if (!session.dismissed) {
          session.dismissed = true;
        }
      });
      setVisiblePortal(null);
      setActiveMessage(null);
      return;
    }

    // Navigating directly from the other portal closes the previous portal's session
    const otherPortal: DailySmilePortal = portal === 'stock' ? 'sales' : 'stock';
    const otherSession = activeSessions.get(otherPortal);
    if (otherSession && !otherSession.dismissed) {
      otherSession.dismissed = true;
    }

    const today = getIstDateString();
    const existingSession = activeSessions.get(portal);

    // React StrictMode double-mount guard: preserve the running 10s timer instead of resetting or hiding
    if (existingSession && existingSession.date === today) {
      if (existingSession.dismissed) {
        setVisiblePortal(null);
        setActiveMessage(null);
        return;
      }
      const elapsed = Date.now() - existingSession.startedAt;
      const remaining = AUTO_CLOSE_MS - elapsed;
      if (remaining <= 0) {
        existingSession.dismissed = true;
        setVisiblePortal(null);
        setActiveMessage(null);
        return;
      }
      setVisiblePortal(portal);
      setActiveMessage(existingSession.message);
      timerRef.current = window.setTimeout(() => dismiss(portal, true), remaining);
      return () => clearAutoCloseTimer();
    }

    // Check if this portal's Daily Smile was already shown today (IST)
    const stored = readStoredRecord(portal);
    if (stored && stored.date === today) {
      activeSessions.set(portal, {
        date: today,
        message: DAILY_SMILE_MESSAGES[0],
        index: stored.index,
        startedAt: 0,
        dismissed: true,
      });
      setVisiblePortal(null);
      setActiveMessage(null);
      return;
    }

    // Avoid picking the same quote already shown for the other portal today
    const otherStored = readStoredRecord(otherPortal);
    const excludeIdx = otherStored && otherStored.date === today ? otherStored.index : -1;

    const chosenIndex = pickRandomMessageIndex(excludeIdx);
    const chosenMessage = DAILY_SMILE_MESSAGES[chosenIndex];

    // Save immediately so refresh / new tabs will not show it again today
    writeStoredRecord(portal, { date: today, index: chosenIndex });
    activeSessions.set(portal, {
      date: today,
      message: chosenMessage,
      index: chosenIndex,
      startedAt: Date.now(),
      dismissed: false,
    });
    postBroadcast({ type: 'seen', portal, date: today, index: chosenIndex });

    setVisiblePortal(portal);
    setActiveMessage(chosenMessage);

    timerRef.current = window.setTimeout(() => dismiss(portal, true), AUTO_CLOSE_MS);

    return () => {
      clearAutoCloseTimer();
    };
  }, [portal, clearAutoCloseTimer, dismiss]);

  // Cross-tab sync via BroadcastChannel + localStorage storage event
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (!event.key || !event.newValue) return;
      const today = getIstDateString();
      const matchedPortal = (Object.keys(STORAGE_KEYS) as DailySmilePortal[]).find(
        (p) => STORAGE_KEYS[p] === event.key
      );
      if (!matchedPortal) return;

      let recordDate = event.newValue;
      let recordIndex = -1;
      try {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(event.newValue)) {
          const parsed = JSON.parse(event.newValue) as Partial<StoredSmileRecord>;
          recordDate = typeof parsed.date === 'string' ? parsed.date : '';
          recordIndex = typeof parsed.index === 'number' ? parsed.index : -1;
        }
      } catch {
        return;
      }

      if (recordDate === today) {
        memorySeenRecords.set(matchedPortal, { date: today, index: recordIndex });
        const session = activeSessions.get(matchedPortal);
        if (session && session.date === today) {
          session.dismissed = true;
        } else {
          activeSessions.set(matchedPortal, {
            date: today,
            message: DAILY_SMILE_MESSAGES[0],
            index: recordIndex,
            startedAt: 0,
            dismissed: true,
          });
        }
        if (visiblePortal === matchedPortal) {
          dismiss(matchedPortal, false);
        }
      }
    };

    window.addEventListener('storage', handleStorage);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(CHANNEL_NAME);
        channel.onmessage = (event: MessageEvent<BroadcastPayload>) => {
          const data = event.data;
          if (!data || !data.portal || !data.date) return;
          const today = getIstDateString();
          if (data.date !== today) return;

          if (data.type === 'seen' || data.type === 'dismiss') {
            memorySeenRecords.set(data.portal, {
              date: today,
              index: typeof data.index === 'number' ? data.index : -1,
            });
            const session = activeSessions.get(data.portal);
            if (session && session.date === today) {
              session.dismissed = true;
            } else {
              activeSessions.set(data.portal, {
                date: today,
                message: DAILY_SMILE_MESSAGES[0],
                index: typeof data.index === 'number' ? data.index : -1,
                startedAt: 0,
                dismissed: true,
              });
            }
            if (visiblePortal === data.portal) {
              dismiss(data.portal, false);
            }
          }
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (channel) {
        channel.close();
      }
    };
  }, [visiblePortal, dismiss]);

  // Dismiss immediately on Escape key
  useEffect(() => {
    if (!visiblePortal) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismiss(visiblePortal, true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visiblePortal, dismiss]);

  if (!visiblePortal || !activeMessage) return null;

  const theme = PORTAL_META[visiblePortal];
  const greeting = getIstGreeting();

  return (
    <div
      id={`daily-smile-backdrop-${visiblePortal}`}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/30 backdrop-blur-[6px] animate-smile-backdrop-in"
      onClick={() => dismiss(visiblePortal, true)}
      role="presentation"
    >
      <div
        key={visiblePortal}
        id={`daily-smile-card-${visiblePortal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-smile-message"
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-sm rounded-3xl overflow-hidden ${theme.cardBg} ${theme.cardBorder} ${theme.cardGlow} animate-smile-card-in`}
      >
        {/* Close X Button */}
        <button
          type="button"
          id="daily-smile-close-btn"
          aria-label="Close Daily Smile"
          onClick={() => dismiss(visiblePortal, true)}
          className={`absolute top-3.5 right-3.5 z-10 w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${theme.closeBtn}`}
        >
          <X className="w-4 h-4" />
        </button>

        {/* Card Content */}
        <div className="relative px-6 pt-7 pb-6 sm:px-8 sm:pt-8 sm:pb-7 flex flex-col items-center text-center">
          {/* Quiet Top Kicker */}
          <p className={`text-[11px] font-semibold tracking-[0.14em] uppercase ${theme.kickerText}`}>
            Daily Smile · {greeting}
          </p>
          <p className={`text-[11px] font-medium mt-0.5 ${theme.portalText}`}>
            {theme.label}
          </p>

          {/* Glossy 3D-Style Emoji Orb Mascot with Floating Hearts, Stars & Sparkles */}
          <div className="relative my-6 w-36 h-32 flex items-center justify-center select-none pointer-events-none">
            {/* Pulsing Pastel Halo */}
            <div className={`absolute w-32 h-32 rounded-full blur-md animate-smile-halo ${theme.haloBg}`} />

            {/* Floating Heart (Top Left) */}
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className={`absolute top-1 left-3 w-4 h-4 animate-smile-float-a ${theme.heartColor}`}
            >
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
            </svg>

            {/* Floating Star (Top Right) */}
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className={`absolute top-2 right-2 w-4 h-4 animate-smile-float-b ${theme.starColor}`}
            >
              <path d="M12 2l2.9 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.1-1.01L12 2z" />
            </svg>

            {/* Sparkle (Bottom Left) */}
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className={`absolute bottom-3 left-2 w-3.5 h-3.5 animate-smile-sparkle ${theme.sparkleColor}`}
            >
              <path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6L12 0z" />
            </svg>

            {/* Floating Small Heart (Bottom Right) */}
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className={`absolute bottom-4 right-3 w-3.5 h-3.5 animate-smile-float-c ${theme.heartColor}`}
            >
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
            </svg>

            {/* Mini Sparkle (Middle Left) */}
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className={`absolute top-12 left-0 w-2.5 h-2.5 animate-smile-sparkle-delay ${theme.starColor}`}
            >
              <path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6L12 0z" />
            </svg>

            {/* Glossy 3D Orb Mascot */}
            <div
              className={`relative w-24 h-24 rounded-full flex items-center justify-center animate-smile-orb ${theme.orbGradient} ${theme.orbShadow}`}
            >
              {/* Curved Glass Top Highlight */}
              <div className="absolute top-2.5 left-4 w-9 h-4 rounded-full bg-white/80 blur-[1px] -rotate-20" />
              <div className="absolute top-6 left-3 w-2.5 h-2.5 rounded-full bg-white/75" />
              {/* Bottom Rim Glow */}
              <div className="absolute bottom-2 w-12 h-2.5 rounded-full bg-white/45 blur-[2px]" />
              {/* Mascot Emoji */}
              <span className="relative text-5xl leading-none drop-shadow-[0_4px_6px_rgba(15,23,42,0.16)]">
                {activeMessage.emoji}
              </span>
            </div>
          </div>

          {/* Bold Readable Tanglish Message */}
          <h2
            id="daily-smile-message"
            className="text-lg sm:text-xl font-extrabold text-slate-800 leading-snug tracking-tight max-w-[280px] sm:max-w-[300px]"
          >
            {activeMessage.text}
          </h2>

          {/* Small Footer */}
          <p className="mt-5 text-[10px] font-bold tracking-[0.22em] uppercase text-slate-400">
            GM FASHIONS
          </p>
        </div>

        {/* Bottom 10-second Countdown Progress Bar */}
        <div className={`h-1.5 w-full overflow-hidden ${theme.countdownTrack}`}>
          <div className={`h-full w-full animate-smile-countdown ${theme.countdownBg}`} />
        </div>
      </div>
    </div>
  );
}
