// LAYER: MODEL — data access for this module's collections: native MongoDB
// driver only, indexes created idempotently, document constraints.
// No ODM (Amendment A). Must NOT contain cross-document business flow
// (docs/03 §2.1, §4). Flow: route → controller → service → model.
