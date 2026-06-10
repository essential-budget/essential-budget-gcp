import { describe, it, expect } from 'vitest';
import { extractJsonFromAIResponse } from './JsonUtils';

describe('extractJsonFromAIResponse', () => {
  describe('handles arrays', () => {
    it('returns array unchanged when already clean', () => {
      const input = '[{"actId": "123", "events": []}]';
      expect(extractJsonFromAIResponse(input)).toBe(input);
    });

    it('extracts array from text with prefix', () => {
      const input = 'Here is the JSON: [{"actId": "123"}]';
      expect(extractJsonFromAIResponse(input)).toBe('[{"actId": "123"}]');
    });

    it('extracts array from text with suffix', () => {
      const input = '[{"actId": "123"}] and some trailing text';
      expect(extractJsonFromAIResponse(input)).toBe('[{"actId": "123"}]');
    });

    it('extracts array from markdown code block', () => {
      const input = '```json\n[{"actId": "123"}]\n```';
      expect(extractJsonFromAIResponse(input)).toBe('[{"actId": "123"}]');
    });

    it('extracts array from code block without language', () => {
      const input = '```\n[{"id": 1}, {"id": 2}]\n```';
      expect(extractJsonFromAIResponse(input)).toBe('[{"id": 1}, {"id": 2}]');
    });

    it('handles nested arrays and objects', () => {
      const nested = '[{"events": [{"matches": [{"hash": "abc"}]}]}]';
      const input = `Some text before ${nested} and after`;
      expect(extractJsonFromAIResponse(input)).toBe(nested);
    });
  });

  describe('handles objects', () => {
    it('returns object unchanged when already clean', () => {
      const input = '{"budget": {"nm": "Test"}}';
      expect(extractJsonFromAIResponse(input)).toBe(input);
    });

    it('extracts object from text with prefix', () => {
      const input = 'Here is your budget: {"name": "Budget"}';
      expect(extractJsonFromAIResponse(input)).toBe('{"name": "Budget"}');
    });

    it('extracts object from text with suffix', () => {
      const input = '{"name": "Budget"} hope this helps!';
      expect(extractJsonFromAIResponse(input)).toBe('{"name": "Budget"}');
    });

    it('extracts object from markdown code block', () => {
      const input = '```json\n{"budget": "data"}\n```';
      expect(extractJsonFromAIResponse(input)).toBe('{"budget": "data"}');
    });

    it('handles nested objects', () => {
      const nested = '{"a": {"b": {"c": "deep"}}}';
      const input = `Prefix ${nested} suffix`;
      expect(extractJsonFromAIResponse(input)).toBe(nested);
    });
  });

  describe('determines correct start character', () => {
    it('uses array when it comes before object', () => {
      // Array at position 5, object inside at position 6
      const input = 'text [{"key": "value"}] more';
      expect(extractJsonFromAIResponse(input)).toBe('[{"key": "value"}]');
    });

    it('uses object when it comes before array', () => {
      // Object at position 5, array inside at position 14
      const input = 'text {"items": [1, 2, 3]} more';
      expect(extractJsonFromAIResponse(input)).toBe('{"items": [1, 2, 3]}');
    });
  });

  describe('markdown code block variations', () => {
    it('extracts object from code block without language', () => {
      const input = '```\n{"name": "Test"}\n```';
      expect(extractJsonFromAIResponse(input)).toBe('{"name": "Test"}');
    });

    it('handles code block with text before the fences', () => {
      const input = 'Here is my response:\n\n```json\n[{"id": 1}]\n```';
      expect(extractJsonFromAIResponse(input)).toBe('[{"id": 1}]');
    });

    it('handles code block with text after the fences', () => {
      const input =
        '```json\n{"data": true}\n```\n\nLet me know if you need anything else!';
      expect(extractJsonFromAIResponse(input)).toBe('{"data": true}');
    });

    it('handles code block with text before and after', () => {
      const input =
        'I analyzed the transactions:\n\n```json\n[{"actId": "abc"}]\n```\n\nHope this helps!';
      expect(extractJsonFromAIResponse(input)).toBe('[{"actId": "abc"}]');
    });

    it('handles extra whitespace inside code block', () => {
      const input = '```json\n\n  {"key": "value"}  \n\n```';
      expect(extractJsonFromAIResponse(input)).toBe('{"key": "value"}');
    });

    it('handles code block with carriage returns', () => {
      const input = '```json\r\n{"key": "value"}\r\n```';
      expect(extractJsonFromAIResponse(input)).toBe('{"key": "value"}');
    });

    it('handles lowercase json language specifier', () => {
      const input = '```json\n[1, 2, 3]\n```';
      expect(extractJsonFromAIResponse(input)).toBe('[1, 2, 3]');
    });
  });

  describe('edge cases', () => {
    it('returns input unchanged when no JSON found', () => {
      const input = 'Just some plain text';
      expect(extractJsonFromAIResponse(input)).toBe(input);
    });

    it('handles empty array', () => {
      const input = '[]';
      expect(extractJsonFromAIResponse(input)).toBe('[]');
    });

    it('handles empty object', () => {
      const input = '{}';
      expect(extractJsonFromAIResponse(input)).toBe('{}');
    });

    it('handles whitespace around JSON', () => {
      const input = '   \n  [{"id": 1}]  \n  ';
      expect(extractJsonFromAIResponse(input)).toBe('[{"id": 1}]');
    });

    it('handles complex real-world AI transaction matching response', () => {
      const realResponse = `[
  {
    "actId": "26d3bea0-b172-47bd-b696-c7c2288e8ee0",
    "events": [
      {"itmId": "adb06444-4260-4622-b1f0-18cba41d27c5", "pos": 1, "trk": false, "matches": [{"hash": "abc123"}]}
    ]
  }
]`;
      const result = extractJsonFromAIResponse(realResponse);
      // Should parse as valid JSON
      expect(() => JSON.parse(result)).not.toThrow();
      const parsed = JSON.parse(result);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0].actId).toBe('26d3bea0-b172-47bd-b696-c7c2288e8ee0');
    });
  });
});
