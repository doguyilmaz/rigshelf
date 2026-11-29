import { expect, test } from 'bun:test';
import { linksIn, parseSkillsFind } from '../src/services/LinkResolver';

test('finds repositories and Skills in links, install commands and marketplace commands', () => {
  expect(
    linksIn(
      [
        'https://github.com/emilkowalski/skills',
        'https://github.com/expo/skills/tree/main/plugins/expo/skills/expo-ui/SKILL.md',
        'https://skills.sh/figma/mcp-server-guide/figma-use',
        'bunx skills add vercel-labs/agent-skills@web-design-guidelines',
        'npx skills add callstack/agent-skills --skill upgrading-react-native',
        '/plugin marketplace add anthropics/claude-code',
      ].join('\n'),
    ),
  ).toEqual([
    { repo: 'emilkowalski/skills', skill: undefined, path: undefined },
    { repo: 'expo/skills', skill: 'expo-ui', path: 'plugins/expo/skills/expo-ui' },
    { repo: 'figma/mcp-server-guide', skill: 'figma-use' },
    { repo: 'vercel-labs/agent-skills', skill: 'web-design-guidelines' },
    { repo: 'callstack/agent-skills', skill: 'upgrading-react-native' },
    { repo: 'anthropics/claude-code' },
  ]);
});

test('reads skills.sh search output with colors', () => {
  expect(
    parseSkillsFind(
      'Install with npx skills add <owner/repo@skill>\n\x1b[1memilkowalski/skills@emil-design-eng\x1b[0m 12K installs\n└ https://skills.sh/emilkowalski/skills/emil-design-eng\n',
    ),
  ).toEqual([{ repo: 'emilkowalski/skills', skill: 'emil-design-eng' }]);
});
