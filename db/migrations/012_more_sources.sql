-- New source types: Linear, Notion, Confluence and meeting notes.
alter type source_type add value if not exists 'linear';
alter type source_type add value if not exists 'notion';
alter type source_type add value if not exists 'confluence';
alter type source_type add value if not exists 'meeting';
