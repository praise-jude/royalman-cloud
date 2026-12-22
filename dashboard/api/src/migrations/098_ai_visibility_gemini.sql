-- The weekly AI answers check runs on Google Gemini (Perplexity is added later, once its key is paid for).
UPDATE service_packages
   SET features = array_replace(features, '10 customer questions checked every week on Perplexity and Google Gemini', '10 customer questions checked every week on Google Gemini')
 WHERE id = 'ai-visibility';
UPDATE service_packages
   SET features = array_replace(features, '30 customer questions checked every week on Perplexity and Google Gemini', '30 customer questions checked every week on Google Gemini')
 WHERE id = 'ai-visibility-business';
