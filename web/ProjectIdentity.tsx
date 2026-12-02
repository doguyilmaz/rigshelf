import { t } from './i18n';

const platformTags = {
  mobile: ['mobile', 'ios', 'android'],
  web: ['web', 'nextjs', 'astro', 'nuxt', 'svelte', 'vue'],
  desktop: ['desktop', 'macos', 'electron', 'tauri'],
  game: ['game', 'unity', 'godot', 'unreal'],
  backend: ['backend', 'api', 'hono', 'fastapi', 'django', 'express', 'fastify', 'ktor'],
  cli: ['cli'],
};

export type Platform = keyof typeof platformTags | 'other';
export const platformOrder = [
  'mobile',
  'web',
  'desktop',
  'game',
  'backend',
  'cli',
  'other',
] as const;
export const platformLabels: Record<Platform, string> = {
  mobile: 'Mobile',
  web: 'Web',
  desktop: 'Desktop',
  game: 'Games',
  backend: 'Backend & API',
  cli: 'CLI',
  other: 'Other',
};
const frameworkNames: Record<string, string> = {
  expo: 'Expo',
  'react-native': 'React Native',
  flutter: 'Flutter',
  swiftui: 'SwiftUI',
  swift: 'Swift',
  kotlin: 'Kotlin',
  'objective-c': 'Objective-C',
  nextjs: 'Next.js',
  astro: 'Astro',
  nuxt: 'Nuxt',
  vue: 'Vue',
  svelte: 'Svelte',
  react: 'React',
  unity: 'Unity',
  csharp: 'C#',
  godot: 'Godot',
  unreal: 'Unreal Engine',
  electron: 'Electron',
  tauri: 'Tauri',
  hono: 'Hono',
  fastapi: 'FastAPI',
  django: 'Django',
  flask: 'Flask',
  express: 'Express',
  fastify: 'Fastify',
  ktor: 'Ktor',
  gin: 'Gin',
  fiber: 'Fiber',
  dotnet: '.NET',
  bun: 'Bun',
  go: 'Go',
  rust: 'Rust',
  python: 'Python',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  ios: 'iOS',
  android: 'Android',
  macos: 'macOS',
  'react-query': 'TanStack Query',
  cloudflare: 'Cloudflare',
  firebase: 'Firebase',
};
const highlights: Record<Platform, string[]> = {
  mobile: ['expo', 'flutter', 'react-native', 'swiftui', 'swift', 'kotlin', 'objective-c'],
  web: ['nextjs', 'astro', 'nuxt', 'svelte', 'vue', 'flutter', 'expo', 'react'],
  desktop: ['tauri', 'electron', 'flutter', 'swiftui', 'swift', 'kotlin'],
  game: ['unity', 'godot', 'unreal'],
  backend: [
    'hono',
    'fastapi',
    'django',
    'flask',
    'express',
    'fastify',
    'ktor',
    'gin',
    'fiber',
    'dotnet',
    'go',
    'python',
  ],
  cli: ['rust', 'go', 'bun', 'swift', 'python', 'typescript'],
  other: ['flutter', 'swift', 'kotlin', 'rust', 'go', 'python', 'typescript', 'javascript'],
};

export function stackName(tag: string) {
  return Object.hasOwn(frameworkNames, tag) ? frameworkNames[tag]! : tag;
}

export function projectPlatforms(stacks: readonly string[]): Platform[] {
  const tags = new Set(stacks.map((tag) => tag.toLowerCase()));
  const matches = platformOrder.filter(
    (kind) => kind !== 'other' && platformTags[kind].some((tag) => tags.has(tag)),
  );
  if (matches.length) return matches;
  return tags.has('expo') || tags.has('react-native') ? ['mobile'] : ['other'];
}

export function platformDescription(platform: Platform, stacks: readonly string[]) {
  const tags = new Set(stacks.map((tag) => tag.toLowerCase()));
  let target = t(platformLabels[platform]);
  if (platform === 'mobile') {
    const os = ['ios', 'android'].filter((tag) => tags.has(tag)).map(stackName);
    if (os.length) target = os.join(' + ');
  } else if (platform === 'desktop' && tags.has('macos')) target = 'macOS';
  else if (platform === 'other') target = t('Project');
  const framework = highlights[platform].find((tag) => tags.has(tag));
  return {
    target,
    framework: framework ? stackName(framework) : platform === 'other' ? stacks[0] : undefined,
  };
}

function PlatformDrawing({ kind, stacks }: { kind: Platform; stacks: readonly string[] }) {
  switch (kind) {
    case 'mobile':
      if (stacks.includes('ios') !== stacks.includes('android')) {
        const android = stacks.includes('android');
        return (
          <g transform="rotate(-6 32 32)">
            <rect className="project-art-back" x="19" y="11" width="29" height="46" rx="6" />
            <rect className="project-art-face" x="16" y="8" width="29" height="46" rx="6" />
            {android ? (
              <circle cx="30.5" cy="13.5" r="1" fill="currentColor" />
            ) : (
              <path d="M26 13h9" />
            )}
            <rect className="project-art-wash" x="20" y="20" width="21" height="15" rx="2" />
            <path className="project-art-accent" d="M22 40h12m-12 4h8" />
            <path d="M27 49h7" />
          </g>
        );
      }
      return (
        <>
          <g transform="rotate(12 40 32)" className="project-art-back">
            <rect x="31" y="13" width="21" height="37" rx="4.5" />
            <path d="M39 17h5" />
          </g>
          <g transform="rotate(-9 26 33)">
            <rect className="project-art-face" x="13" y="11" width="25" height="42" rx="5.5" />
            <path d="M22 16h7" />
            <path className="project-art-wash" d="M17 28h17v15H17z" />
            <path d="M22 48h7" />
          </g>
        </>
      );
    case 'web':
      return (
        <g transform="rotate(-6 32 32)">
          <rect className="project-art-back" x="16" y="18" width="39" height="32" rx="3" />
          <rect className="project-art-face" x="9" y="13" width="42" height="32" rx="3" />
          <path d="M10 22h40" />
          <path d="M15 17.5h.5m4 0h.5" />
          <path className="project-art-wash" d="M14 27h11v13H14z" />
          <path d="M30 29h13m-13 6h8" />
        </g>
      );
    case 'desktop':
      return (
        <g transform="rotate(-4 32 32)">
          <path className="project-art-back" d="M27 41h10l2 9h-14z" />
          <rect className="project-art-face" x="8" y="12" width="48" height="32" rx="4" />
          <path className="project-art-wash" d="M13 17h38v20H13z" />
          <path d="M20 51h24" />
        </g>
      );
    case 'game':
      return (
        <g transform="rotate(-10 32 32)">
          <path
            className="project-art-back"
            d="M28 22h12c10-4 15 2 17 19 1 9-5 13-12 5l-5-5H26l-7 6c-8 7-13 2-10-9 3-15 8-22 19-16Z"
          />
          <path
            className="project-art-face"
            d="M27 18h12c10-4 15 2 17 19 1 9-5 13-12 5l-5-5H25l-7 6c-8 7-13 2-10-9 3-15 8-22 19-16Z"
          />
          <path d="M18 27h10m-5-5v10" />
          <circle cx="40" cy="27" r="1.6" />
          <circle cx="46" cy="23" r="1.6" />
        </g>
      );
    case 'backend':
      return (
        <g transform="rotate(-6 32 32)">
          {[13, 28, 43].map((y) => (
            <g key={y}>
              <rect className="project-art-face" x="11" y={y} width="42" height="11" rx="3" />
              <path d={`M17 ${y + 5.5}h2m5 0h1`} />
              <path className="project-art-accent" d={`M40 ${y + 5.5}h6`} />
            </g>
          ))}
        </g>
      );
    case 'cli':
      return (
        <g transform="rotate(-6 32 32)">
          <rect className="project-art-back" x="15" y="20" width="40" height="31" rx="4" />
          <rect className="project-art-face" x="9" y="14" width="42" height="32" rx="4" />
          <path d="M16 22h.5m4 0h.5m-4 7 5 4-5 4m10 0h8" />
        </g>
      );
    case 'other':
      return (
        <g transform="rotate(-6 32 32)">
          <path className="project-art-back" d="M9 19q0-3 3-3h14l5 5h19q3 0 3 4v20H9z" />
          <path
            className="project-art-face"
            d="M11 27h42q3 0 2 4l-4 15q0 2-3 2H13q-3 0-3-3L8 31q0-4 3-4z"
          />
        </g>
      );
  }
}

export function ProjectStamp({
  stacks,
  platform = projectPlatforms(stacks)[0]!,
  small = false,
}: {
  stacks: readonly string[];
  platform?: Platform;
  small?: boolean;
}) {
  return (
    <span
      className={`project-stamp${small ? ' small' : ''}`}
      data-platform={platform}
      aria-hidden="true"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 64 64"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <PlatformDrawing kind={platform} stacks={stacks} />
      </svg>
    </span>
  );
}
