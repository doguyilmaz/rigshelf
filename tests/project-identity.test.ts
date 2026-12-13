import { expect, test } from 'bun:test';
import { platformDescription, projectPlatforms } from '../web/ProjectIdentity';

test('a project without a known stack is labelled like its filter tab', () => {
  const platforms = projectPlatforms(['python']);
  expect(platforms).toEqual(['other']);
  expect(platformDescription('other', ['python'])).toEqual({
    target: 'Other',
    framework: 'Python',
  });
});
