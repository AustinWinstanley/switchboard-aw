import { describe, expect, it } from 'vitest';
import { csvRow } from '../src/lib/csv';

describe('csvRow', () => {
  it('joins cells with commas and ends the row with CRLF', () => {
    expect(csvRow(['Atrium', 4, 'confirmed'])).toBe('Atrium,4,confirmed\r\n');
  });

  it.each([
    ['a comma', 'Lindqvist, Theo', '"Lindqvist, Theo"'],
    ['a double quote', 'The "Den"', '"The ""Den"""'],
    ['a line feed', 'Room\n2', '"Room\n2"'],
    ['a carriage return', 'Room\r2', '"Room\r2"'],
  ])('quotes a cell containing %s', (_, cell, expected) => {
    expect(csvRow([cell])).toBe(`${expected}\r\n`);
  });

  it('keeps empty cells and Unicode text as they are', () => {
    expect(csvRow(['', 'Zoë Müller', '会議室'])).toBe(',Zoë Müller,会議室\r\n');
  });

  it.each([
    ['=', '=1+1', "'=1+1"],
    ['+', '+44 20 7946 0000', "'+44 20 7946 0000"],
    ['-', '-2+3', "'-2+3"],
    ['@', '@SUM(A1)', "'@SUM(A1)"],
    ['a tab', '\t=1+1', "'\t=1+1"],
    ['a carriage return', '\r=1+1', '"\'\r=1+1"'],
  ])('stops text starting with %s from being read as a formula', (_, cell, expected) => {
    expect(csvRow([cell])).toBe(`${expected}\r\n`);
  });

  it('both guards and quotes a formula that contains special characters', () => {
    expect(csvRow(['=HYPERLINK("http://x.example","Pay")'])).toBe(
      `"'=HYPERLINK(""http://x.example"",""Pay"")"\r\n`,
    );
  });

  it('leaves formula characters inside text, and negative numbers, alone', () => {
    expect(csvRow(['Desk=A', 'a-b@example.com', -5])).toBe('Desk=A,a-b@example.com,-5\r\n');
  });
});
