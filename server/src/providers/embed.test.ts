import { describe, expect, it } from 'vitest';
import { refusedInEmbed } from './registry.js';

const page = (status: string, reason = '') =>
  `<script>ytcfg.set({"embedded_player_response":"{\\"previewPlayabilityStatus\\":{\\"status\\":\\"${status}\\",\\"reason\\":\\"${reason}\\"}}"})</script>`;

describe('whether a video may be played on our site', () => {
  it('believes YouTube when it says no', () => {
    expect(refusedInEmbed(page('UNPLAYABLE', 'Video unavailable'))).toBe(true);
    expect(refusedInEmbed(page('OK'))).toBe(false);
  });

  it('gives the benefit of the doubt', () => {
    expect(refusedInEmbed(page('LOGIN_REQUIRED', "Sign in to confirm you're not a bot"))).toBe(false);
    expect(refusedInEmbed(page('UNPLAYABLE', 'Not available in your country'))).toBe(false);
    expect(refusedInEmbed('<html>something else</html>')).toBe(false);
  });
});
