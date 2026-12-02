import type { Preset } from './model';
import { slug } from './safety';
import type { Store } from './store';

const presets: Preset[] = [
  {
    id: 'base',
    name: 'Essentials',
    description: 'A small shared foundation. Add only what the project needs.',
    parentId: null,
    stacks: [],
    selectors: [],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'mobile',
    name: 'Mobile',
    description: 'Shared mobile design and interaction practices.',
    parentId: 'base',
    stacks: ['mobile'],
    selectors: ['mobile-native'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'react-native',
    name: 'React Native',
    description: 'Bare React Native, native modules, gestures and navigation.',
    parentId: 'mobile',
    stacks: ['mobile', 'react-native'],
    selectors: ['react-native-best-practices', 'gestures', 'react-navigation'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'expo',
    name: 'Expo + React Native',
    description: 'Expo Router, native UI and a focused React Native foundation.',
    parentId: 'react-native',
    stacks: ['mobile', 'react-native', 'expo'],
    selectors: ['building-native-ui', 'expo-ui-swiftui', 'expo-ui-jetpack-compose'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'ios',
    name: 'iOS · SwiftUI',
    description: 'Swift, SwiftUI and Apple platform conventions.',
    parentId: 'mobile',
    stacks: ['mobile', 'ios', 'swift'],
    selectors: ['write-swift', 'swiftui', 'apple-design'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'android',
    name: 'Android · Kotlin',
    description: 'Kotlin and Android with Compose.',
    parentId: 'mobile',
    stacks: ['mobile', 'android', 'kotlin'],
    selectors: ['kotlin', 'jetpack-compose'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'macos',
    name: 'macOS',
    description: 'Native desktop apps in Swift and AppKit/SwiftUI.',
    parentId: 'base',
    stacks: ['macos', 'swift'],
    selectors: ['write-swift', 'swiftui'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'web',
    name: 'Web',
    description: 'A clear frontend design and accessible interfaces.',
    parentId: 'base',
    stacks: ['web'],
    selectors: ['frontend-design', 'web-design-guidelines'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'next',
    name: 'Next.js',
    description: 'React, Next.js conventions and frontend design.',
    parentId: 'web',
    stacks: ['web', 'react', 'nextjs'],
    selectors: ['next-best-practices', 'vercel-react-best-practices'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'backend',
    name: 'API / Backend',
    description: 'API contracts, error handling and service boundaries.',
    parentId: 'base',
    stacks: ['backend'],
    selectors: ['api-design'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'bun-hono',
    name: 'Bun + Hono',
    description: 'TypeScript APIs with Bun and Hono.',
    parentId: 'backend',
    stacks: ['backend', 'typescript', 'bun', 'hono'],
    selectors: ['hono', 'bun'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'go',
    name: 'Go',
    description: 'Go services and explicit API boundaries.',
    parentId: 'backend',
    stacks: ['backend', 'go'],
    selectors: ['golang', 'go-best'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
];

presets.push(
  {
    id: 'swift',
    name: 'Swift package',
    description: 'Swift libraries and shared Apple platform code.',
    parentId: 'base',
    stacks: ['swift'],
    selectors: ['write-swift'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'objc',
    name: 'iOS · Objective-C',
    description: 'Existing Objective-C apps and Swift interoperability.',
    parentId: 'mobile',
    stacks: ['ios', 'mobile', 'objective-c'],
    selectors: ['ios', 'objective-c'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'kotlin',
    name: 'Kotlin / JVM',
    description: 'Kotlin libraries, JVM services and explicit API contracts.',
    parentId: 'backend',
    stacks: ['kotlin', 'backend'],
    selectors: ['kotlin', 'api-design'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'astro',
    name: 'Astro',
    description: 'Content sites and focused interactive islands.',
    parentId: 'web',
    stacks: ['astro', 'web'],
    selectors: ['astro'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
  {
    id: 'cli',
    name: 'CLI / Developer tools',
    description: 'Command-line tools, useful errors and scripting contracts.',
    parentId: 'base',
    stacks: ['cli'],
    selectors: ['api-design'],
    entryIds: [],
    excludedIds: [],
    providers: ['claude', 'codex'],
  },
);

const mobileReleaseKit: Preset = {
  id: 'mobile-release-insights',
  name: 'Mobile release insights',
  description:
    'Review Expo updates, runtime health and store releases using assets saved in your Library.',
  parentId: 'mobile',
  stacks: ['mobile', 'ios', 'android'],
  selectors: [
    'eas-update-insights',
    'expo-mcp',
    'firebase',
    'instana',
    'asc-analytics-reports',
    'app-store-connect',
    'google-play',
  ],
  entryIds: [],
  excludedIds: [],
  providers: ['claude', 'codex'],
};

export function seed(store: Store): void {
  if (store.get('meta', 'seed-mobile-release-v1')) return;
  store.transaction(() => {
    if (store.get('meta', 'seed-mobile-release-v1')) return;
    if (!store.get('meta', 'seed-v1')) {
      for (const preset of presets)
        if (!store.get('preset', preset.id)) store.put('preset', preset);
      store.put('meta', { id: 'seed-v1', name: slug('version one') });
    }
    if (!store.get('preset', mobileReleaseKit.id)) {
      const parentId = store.get('preset', 'mobile') ? 'mobile' : null;
      store.put('preset', { ...mobileReleaseKit, parentId });
    }
    store.put('meta', { id: 'seed-mobile-release-v1' });
  });
}
