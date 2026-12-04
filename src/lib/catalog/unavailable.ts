export class CatalogUnavailableError extends Error {
  constructor() {
    super('Inventari perkohesisht i padisponueshem');
    this.name = 'CatalogUnavailableError';
  }
}
