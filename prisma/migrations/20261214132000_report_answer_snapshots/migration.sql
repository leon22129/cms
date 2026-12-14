UPDATE report_submissions rs
SET answers = converted.answers
FROM (
  SELECT
    rs_inner.id,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'fieldId', answer.key,
          'label', COALESCE(rf.label, answer.key),
          'value', answer.value,
          'sortOrder', COALESCE(rf.sort_order, answer.position - 1)
        )
        ORDER BY COALESCE(rf.sort_order, answer.position - 1), answer.position
      ) FILTER (WHERE answer.key IS NOT NULL),
      '[]'::jsonb
    ) AS answers
  FROM report_submissions rs_inner
  LEFT JOIN LATERAL jsonb_each(rs_inner.answers) WITH ORDINALITY AS answer(key, value, position)
    ON true
  LEFT JOIN report_fields rf ON rf.id::text = answer.key
  WHERE jsonb_typeof(rs_inner.answers) = 'object'
  GROUP BY rs_inner.id
) converted
WHERE rs.id = converted.id;
