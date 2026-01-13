-- Sample Amazon products for local development/testing
-- Run manually: psql -d your_db -f seeds/amazon_products_sample.sql
--
-- NOTE: Replace 'your-affiliate-tag' with your actual Amazon Associates tag

-- Clear existing sample data (if re-running)
DELETE FROM amazon_products WHERE asin IN (
  'B08N5WRWNW', 'B0002DHXX2', 'B00063422A',
  'B07CWKJ5ZQ', 'B07D4F2W5X',
  'B00006IE4H', 'B001E6C98M',
  'B00FLYWNYQ', 'B074XLBFQ2',
  'B01AVDVHTI', 'B07VQBYKPC'
);

-- Pet Supplies
INSERT INTO amazon_products (asin, name, affiliate_link, image_url, rating, category_keywords, category_name, priority)
VALUES
  ('B08N5WRWNW', 'Purina Pro Plan High Protein Dog Food', 'https://www.amazon.com/dp/B08N5WRWNW?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/81MMAznWPCL._AC_SL1500_.jpg', 4.7, to_tsvector('english', 'pet dog puppy food kibble treats animal canine purina nutrition'), 'Pet Supplies', 10),
  ('B0002DHXX2', 'KONG Classic Dog Toy', 'https://www.amazon.com/dp/B0002DHXX2?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/81xmSfCWZdL._AC_SL1500_.jpg', 4.7, to_tsvector('english', 'pet dog puppy toy kong chew play animal'), 'Pet Supplies', 8),
  ('B00063422A', 'Purina Tidy Cats Clumping Cat Litter', 'https://www.amazon.com/dp/B00063422A?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/81isvSuFmBL._AC_SL1500_.jpg', 4.6, to_tsvector('english', 'pet cat kitten litter box feline purina tidy'), 'Pet Supplies', 9);

-- Baby Products
INSERT INTO amazon_products (asin, name, affiliate_link, image_url, rating, category_keywords, category_name, priority)
VALUES
  ('B07CWKJ5ZQ', 'Pampers Swaddlers Diapers Size 1', 'https://www.amazon.com/dp/B07CWKJ5ZQ?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/81Z4rLpkJkL._AC_SL1500_.jpg', 4.8, to_tsvector('english', 'baby infant diapers nappy newborn pampers child toddler'), 'Baby Products', 10),
  ('B07D4F2W5X', 'Baby Wipes Pampers Sensitive', 'https://www.amazon.com/dp/B07D4F2W5X?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/91MmGfP-fyL._AC_SL1500_.jpg', 4.8, to_tsvector('english', 'baby infant wipes sensitive newborn child toddler pampers'), 'Baby Products', 9);

-- Office Supplies
INSERT INTO amazon_products (asin, name, affiliate_link, image_url, rating, category_keywords, category_name, priority)
VALUES
  ('B00006IE4H', 'Post-it Super Sticky Notes', 'https://www.amazon.com/dp/B00006IE4H?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/81dT8wLsMtL._AC_SL1500_.jpg', 4.8, to_tsvector('english', 'office supplies notes sticky post-it paper desk work'), 'Office Supplies', 8),
  ('B001E6C98M', 'Sharpie Permanent Markers, Fine Point', 'https://www.amazon.com/dp/B001E6C98M?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/91dz4vtb2vL._AC_SL1500_.jpg', 4.8, to_tsvector('english', 'office supplies markers sharpie pens writing desk work'), 'Office Supplies', 7);

-- Kitchen
INSERT INTO amazon_products (asin, name, affiliate_link, image_url, rating, category_keywords, category_name, priority)
VALUES
  ('B00FLYWNYQ', 'Instant Pot Duo 7-in-1 Electric Pressure Cooker', 'https://www.amazon.com/dp/B00FLYWNYQ?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/71V1LrY1MSL._AC_SL1500_.jpg', 4.7, to_tsvector('english', 'kitchen cooking appliance instant pot pressure cooker meal prep'), 'Kitchen', 10),
  ('B074XLBFQ2', 'Lodge Pre-Seasoned Cast Iron Skillet', 'https://www.amazon.com/dp/B074XLBFQ2?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/91G+wCRLCoL._AC_SL1500_.jpg', 4.7, to_tsvector('english', 'kitchen cooking pan skillet cast iron lodge cookware'), 'Kitchen', 9);

-- Fitness
INSERT INTO amazon_products (asin, name, affiliate_link, image_url, rating, category_keywords, category_name, priority)
VALUES
  ('B01AVDVHTI', 'Fitbit Charge 5 Advanced Fitness Tracker', 'https://www.amazon.com/dp/B01AVDVHTI?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/71jY7d0N6QL._AC_SL1500_.jpg', 4.4, to_tsvector('english', 'fitness exercise workout gym sports tracker fitbit health'), 'Fitness', 10),
  ('B07VQBYKPC', 'Amazon Basics Neoprene Dumbbell Weights', 'https://www.amazon.com/dp/B07VQBYKPC?tag=your-affiliate-tag', 'https://m.media-amazon.com/images/I/71dh3OQpKjL._AC_SL1500_.jpg', 4.7, to_tsvector('english', 'fitness exercise workout gym sports weights dumbbells strength'), 'Fitness', 8);

-- Verify
SELECT category_name, COUNT(*) as count FROM amazon_products GROUP BY category_name ORDER BY category_name;
