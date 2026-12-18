export type ResearchLinkRegion = 'by-lt' | 'ru-ua' | 'pl' | 'global' | 'web';

export type ResearchLinkCategory =
  | 'nobility'
  | 'vital'
  | 'military'
  | 'repression'
  | 'archives'
  | 'trees'
  | 'cemeteries'
  | 'jewish'
  | 'forum'
  | 'web';

export interface ResearchLink {
  id: string;
  name: string;
  homeUrl: string;
  /** URL with placeholders: {given} {surname} {fullName} {birthYear} {deathYear} {place} {query} */
  searchTemplate?: string;
  region: ResearchLinkRegion;
  category: ResearchLinkCategory;
  lang: string[];
  notes?: string;
  /** 'verified': template checked against the live site. 'reported': from published URLs/libraries (site blocks bots). Only meaningful with searchTemplate. */
  templateStatus?: 'verified' | 'reported';
}

export interface LinkContext {
  given?: string;
  surname?: string;
  birthYear?: number | string;
  deathYear?: number | string;
  place?: string;
}
