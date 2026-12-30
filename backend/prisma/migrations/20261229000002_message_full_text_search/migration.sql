-- Immutable normalization keeps the index and query language consistent.
CREATE FUNCTION public.chat_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(lower(replace(replace(replace(replace(
    CASE WHEN value LIKE 'meomeo-rich-v1:%'
      THEN regexp_replace(substr(value, 16), '<[^>]*>', ' ', 'g') ELSE coalesce(value, '') END,
    '&nbsp;', ' '), '&amp;', '&'), '&lt;', '<'), '&gt;', '>')),
    'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
    'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd');
$$;
CREATE INDEX messages_body_full_text_idx ON messages
USING GIN (to_tsvector('simple', public.chat_search_text(body)));
