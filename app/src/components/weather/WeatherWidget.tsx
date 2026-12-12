import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Cloud, CloudFog, CloudLightning, CloudRain, Droplets, LocateFixed, Moon, Snowflake, Sun } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import type { WeatherData } from '@/types';

interface WeatherWidgetProps {
  className?: string;
}

const statusMessages = {
  idle: 'weather',
  loading: 'loading',
  denied: 'weatherLocationDenied',
  'location-error': 'weatherLocationUnavailable',
  'weather-error': 'weatherUnavailable',
};

type WeatherState = { status: keyof typeof statusMessages } | { status: 'ready'; weather: WeatherData };
const REFRESH_INTERVAL = 15 * 60_000;

async function fetchWeather(coords: GeolocationCoordinates, signal: AbortSignal): Promise<WeatherData> {
  const params = new URLSearchParams({
    latitude: coords.latitude.toFixed(2),
    longitude: coords.longitude.toFixed(2),
    current: 'temperature_2m,relative_humidity_2m,weather_code,is_day',
    forecast_days: '1',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error(`Weather request failed (${response.status})`);

  const { current } = await response.json();
  if (!current || !Number.isFinite(current.temperature_2m) || !Number.isFinite(current.relative_humidity_2m)) {
    throw new Error('Current weather is missing');
  }
  return {
    temperature: current.temperature_2m,
    humidity: current.relative_humidity_2m,
    weatherCode: current.weather_code,
    isDay: current.is_day === 1,
  };
}

function conditionIcon({ weatherCode, isDay }: WeatherData) {
  if (weatherCode === 0 || weatherCode === 1) return isDay ? Sun : Moon;
  if (weatherCode === 45 || weatherCode === 48) return CloudFog;
  if (weatherCode >= 95) return CloudLightning;
  if ([71, 73, 75, 77, 85, 86].includes(weatherCode)) return Snowflake;
  if (weatherCode >= 51) return CloudRain;
  return Cloud;
}

export default function WeatherWidget({ className = '' }: WeatherWidgetProps) {
  const { t, language } = useLanguage();
  const [state, setState] = useState<WeatherState>({ status: 'idle' });
  const [locationRequest, setLocationRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let permission: PermissionStatus | undefined;

    async function refresh(coords: GeolocationCoordinates) {
      try {
        const weather = await fetchWeather(coords, signal);
        if (!signal.aborted) setState({ status: 'ready', weather });
      } catch {
        if (!signal.aborted) setState({ status: 'weather-error' });
      } finally {
        if (!signal.aborted) timer = setTimeout(() => void refresh(coords), REFRESH_INTERVAL);
      }
    }

    function locate() {
      if (!navigator.geolocation) {
        setState({ status: 'location-error' });
        return;
      }
      setState({ status: 'loading' });
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (!signal.aborted) void refresh(coords);
        },
        (error) => {
          if (!signal.aborted) setState({ status: error.code === 1 ? 'denied' : 'location-error' });
        },
        { maximumAge: 5 * 60_000, timeout: 10_000 },
      );
    }

    function onPermissionChange() {
      if (permission?.state === 'granted') return;
      controller.abort();
      clearTimeout(timer);
      setState({ status: permission?.state === 'denied' ? 'denied' : 'idle' });
    }

    async function start() {
      try {
        permission = await navigator.permissions?.query({ name: 'geolocation' });
      } catch {
        // The location prompt still works without permission status.
      }
      if (signal.aborted) return;
      permission?.addEventListener('change', onPermissionChange);
      if (locationRequest > 0 || permission?.state === 'granted') locate();
    }

    void start();
    return () => {
      controller.abort();
      clearTimeout(timer);
      permission?.removeEventListener('change', onPermissionChange);
    };
  }, [locationRequest]);

  const WeatherIcon = state.status === 'ready' ? conditionIcon(state.weather) : LocateFixed;
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });

  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.4 }}
      aria-label={t('weather')}
      className={`glass-strong rounded-2xl px-5 py-3 ${className}`}
    >
      {state.status === 'ready' ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="status">
          <div className="flex items-center gap-2">
            <WeatherIcon aria-hidden="true" className="h-5 w-5 text-[#f4d03f]" />
            <span>
              <span className="sr-only">{t('temperature')} </span>
              <span className="text-2xl font-semibold text-white">{number.format(state.weather.temperature)}</span>
              <span className="text-sm text-white/70"> °C</span>
            </span>
          </div>
          <div className="flex items-center gap-2 border-l border-white/10 pl-4">
            <Droplets aria-hidden="true" className="h-4 w-4 text-blue-300" />
            <span>
              <span className="sr-only">{t('humidity')} </span>
              <span className="text-lg font-medium text-white">{number.format(state.weather.humidity)}</span>
              <span className="text-xs text-white/70">%</span>
            </span>
          </div>
          <div className="flex flex-col text-xs text-white/80">
            <span>{t('weatherNearYou')}</span>
            <a className="underline underline-offset-2 hover:text-white" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              Open-Meteo
            </a>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <WeatherIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-[#f4d03f]" />
          <span role="status" className="text-sm text-white">{t(statusMessages[state.status])}</span>
          {state.status !== 'loading' && (
            <button
              type="button"
              className="min-h-8 text-sm font-semibold text-[#f4d03f] underline underline-offset-4"
              onClick={() => setLocationRequest((count) => count + 1)}
            >
              {t(state.status === 'idle' ? 'weatherUseLocation' : 'weatherRetry')}
            </button>
          )}
        </div>
      )}
    </motion.section>
  );
}
