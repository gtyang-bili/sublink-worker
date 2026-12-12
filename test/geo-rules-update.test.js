import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { generateRuleSets } from '../src/config/ruleGenerators.js';

const input = 'ss://YWVzLTEyOC1nY206dGVzdA@example.com:443#TestNode';

describe('Loyalsoldier geo data + daily auto-update', () => {
  it('clash output points geox-url at Loyalsoldier with 24h auto-update', async () => {
    const builder = new ClashConfigBuilder(input, 'comprehensive', [], null, 'zh-CN', 'test-agent');
    const built = yaml.load(await builder.build());

    expect(built['geodata-mode']).toBe(true);
    expect(built['geo-auto-update']).toBe(true);
    expect(built['geo-update-interval']).toBe(24);
    expect(built['geox-url']).toEqual({
      geoip: 'https://testingcf.jsdelivr.net/gh/Loyalsoldier/v2ray-rules-dat@release/geoip.dat',
      geosite: 'https://testingcf.jsdelivr.net/gh/Loyalsoldier/v2ray-rules-dat@release/geosite.dat',
      mmdb: 'https://testingcf.jsdelivr.net/gh/Loyalsoldier/geoip@release/Country.mmdb',
      asn: 'https://testingcf.jsdelivr.net/gh/Loyalsoldier/geoip@release/GeoLite2-ASN.mmdb',
    });
  });

  it('clash rules include GEOSITE/GEOIP core rules before MATCH for selected categories', async () => {
    const builder = new ClashConfigBuilder(input, 'comprehensive', [], null, 'zh-CN', 'test-agent');
    const built = yaml.load(await builder.build());
    const rules = built.rules;

    expect(rules.some(r => r.startsWith('GEOSITE,category-ads-all,'))).toBe(true);
    expect(rules.some(r => r.startsWith('GEOSITE,private,'))).toBe(true);
    expect(rules.some(r => r.startsWith('GEOIP,private,') && r.endsWith(',no-resolve'))).toBe(true);
    expect(rules.some(r => r.startsWith('GEOSITE,cn,'))).toBe(true);
    expect(rules.some(r => r.startsWith('GEOIP,CN,') && r.endsWith(',no-resolve'))).toBe(true);

    // Core geo rules come after RULE-SET entries and before MATCH.
    const lastRuleSet = Math.max(...rules.map((r, i) => (r.startsWith('RULE-SET,') ? i : -1)));
    const firstGeo = rules.findIndex(r => r.startsWith('GEOSITE,') || r.startsWith('GEOIP,'));
    expect(firstGeo).toBeGreaterThan(lastRuleSet);
    expect(rules[rules.length - 1]).toMatch(/^MATCH,/);
  });

  it('unselected categories do not get core geo rules forced on them', async () => {
    // minimal = Location:CN + Private + Non-China, no Ad Block.
    const builder = new ClashConfigBuilder(input, 'minimal', [], null, 'zh-CN', 'test-agent');
    const built = yaml.load(await builder.build());

    expect(built.rules.some(r => r.includes('category-ads-all'))).toBe(false);
    expect(built.rules.some(r => r.startsWith('GEOIP,CN,'))).toBe(true);
    expect(built.rules.some(r => r.startsWith('GEOSITE,private,'))).toBe(true);
  });

  it('sing-box remote rule-sets refresh every 24h', () => {
    const { site_rule_sets, ip_rule_sets } = generateRuleSets('comprehensive', []);
    const all = [...site_rule_sets, ...ip_rule_sets];
    expect(all.length).toBeGreaterThan(0);
    all.forEach(ruleSet => {
      expect(ruleSet.type).toBe('remote');
      expect(ruleSet.update_interval).toBe('24h');
    });
  });
});
