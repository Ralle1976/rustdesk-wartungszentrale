import { describe, expect, it } from 'vitest';
import { assertSafeGateway } from './rustdeskWire';

describe('assertSafeGateway', () => {
  it('allowsTheEncryptedLine', () => {
    expect(() => { assertSafeGateway('wss://gateway.example/desk'); }).not.toThrow();
  });

  it('allowsThePlainLineToTheLocalMachine', () => {
    expect(() => { assertSafeGateway('ws://localhost:3110/desk'); }).not.toThrow();
    expect(() => { assertSafeGateway('ws://127.0.0.1:3110/desk'); }).not.toThrow();
  });

  it('refusesThePlainLineIntoTheNetwork', () => {
    // The keystrokes of a technician must not travel unencrypted.
    expect(() => { assertSafeGateway('ws://gateway.example/desk'); }).toThrow(/wss/);
  });

  it('refusesAnAddressThatIsNoAddress', () => {
    expect(() => { assertSafeGateway('keine-adresse'); }).toThrow(/gültige Adresse/);
  });
});
