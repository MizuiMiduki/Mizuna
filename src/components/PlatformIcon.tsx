import { Show } from 'solid-js';
import type { AccountPlatform } from '../db/database';

interface PlatformIconProps {
  platform: AccountPlatform;
  size?: number;
  class?: string;
}

export function PlatformIcon(props: PlatformIconProps) {
  const size = () => props.size ?? 16;

  return (
    <Show
      when={props.platform === 'bluesky'}
      fallback={
        <svg
          class={`mizuna-platform-svg is-misskey ${props.class ?? ''}`}
          width={size()}
          height={size()}
          viewBox="0 0 64 64"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M12 46V19c0-3.9 3.1-7 7-7 2.5 0 4.8 1.3 6 3.5L32 27.6l7-12.1c1.2-2.2 3.5-3.5 6-3.5 3.9 0 7 3.1 7 7v27c0 3.3-2.7 6-6 6s-6-2.7-6-6V33.6l-3.1 5.3c-1.8 3.1-6.2 3.1-8 0L24 33.6V46c0 3.3-2.7 6-6 6s-6-2.7-6-6z" />
        </svg>
      }
    >
      <svg
        class={`mizuna-platform-svg is-bluesky ${props.class ?? ''}`}
        width={size()}
        height={size()}
        viewBox="0 0 600 530"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M135.72 44.03C202.216 93.951 273.74 195.17 300 249.49c26.262-54.316 97.782-155.54 164.28-205.46C512.26 8.009 590-19.862 590 68.825c0 17.712-10.155 148.79-16.111 170.07-20.703 73.984-96.144 92.854-163.25 81.433 117.3 19.964 147.14 86.092 82.697 152.22-122.39 125.59-175.91-31.511-189.63-71.766-2.514-7.379-3.69-10.832-3.708-7.896-.017-2.936-1.193.517-3.707 7.896-13.714 40.255-67.233 197.36-189.63 71.766-64.444-66.128-34.605-132.26 82.697-152.22-67.108 11.421-142.55-7.45-163.25-81.433C20.15 217.613 10 86.535 10 68.823 10-19.862 87.742 8.009 135.72 44.03Z" />
      </svg>
    </Show>
  );
}
