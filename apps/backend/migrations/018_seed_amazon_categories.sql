-- Seed Amazon Categories with Production Affiliate Links
-- These category links allow users to browse Amazon by category based on their budget spending patterns.
-- Keywords are broadened to match both category names and item names from user budgets.

-- Clear any existing categories (safe for fresh deployment)
DELETE FROM amazon_categories;

-- Insert production categories with expanded keywords
INSERT INTO amazon_categories (name, affiliate_link, icon_name, category_keywords, priority) VALUES
  -- High-priority general categories
  ('Best Sellers', 'https://amzn.to/4aT22x7', 'trophy', to_tsvector('english', 'best sellers popular top rated trending deals savings shop shopping'), 100),
  ('Hot New Releases', 'https://amzn.to/4qLzLNt', 'flame', to_tsvector('english', 'new releases latest trending hot fresh arrivals'), 99),
  ('Movers & Shakers', 'https://amzn.to/4qmRFXc', 'trending-up', to_tsvector('english', 'trending rising popular movers shakers deals'), 98),
  ('Gift Ideas', 'https://amzn.to/49NBagV', 'gift', to_tsvector('english', 'gift gifts present birthday holiday christmas anniversary wedding shower graduation valentines mothers fathers day'), 97),

  -- Home & Living
  ('Home, Furniture & Kitchen', 'https://amzn.to/3ZaVkeC', 'home', to_tsvector('english', 'home furniture kitchen living room bedroom dining decor interior house apartment condo rent mortgage mattress couch sofa table chair bed sheets pillows blankets towels curtains rugs carpet'), 90),
  ('Home Improvement', 'https://amzn.to/49NCws1', 'hammer', to_tsvector('english', 'home improvement tools repair maintenance diy hardware renovation plumbing electrical paint lumber depot lowes ace handyman contractor fix broken'), 85),
  ('Garden & Outdoor', 'https://amzn.to/4qPzc5g', 'leaf', to_tsvector('english', 'garden outdoor patio lawn plants flowers landscaping yard mower trimmer seeds soil fertilizer hose sprinkler deck furniture grill bbq barbecue'), 80),
  ('Smart Home', 'https://amzn.to/3YC5ZyW', 'bulb', to_tsvector('english', 'smart home automation alexa google assistant echo nest ring doorbell camera security thermostat lights wifi router mesh network'), 75),
  ('Household Essentials', 'https://amzn.to/49AQegL', 'basket', to_tsvector('english', 'household essentials cleaning supplies laundry detergent paper towels toilet tissue trash bags soap cleaner disinfectant sponges mop broom vacuum dustpan'), 85),

  -- Technology
  ('Electronics', 'https://amzn.to/49EyyAP', 'phone-portrait', to_tsvector('english', 'electronics phone smartphone iphone android samsung apple tablet ipad tv television audio video camera gadget tech charger cable adapter battery headphones earbuds speaker bluetooth'), 90),
  ('Computers & Accessories', 'https://amzn.to/4sI8MV6', 'laptop', to_tsvector('english', 'computer laptop desktop pc accessories keyboard mouse monitor webcam usb hub dock stand printer ink toner office macbook dell hp lenovo asus acer'), 88),
  ('Computers', 'https://amzn.to/4aXm4GG', 'desktop', to_tsvector('english', 'computer laptop desktop pc mac windows chromebook imac macbook surface notebook tablet workstation'), 85),
  ('Video Games', 'https://amzn.to/49kDHiA', 'game-controller', to_tsvector('english', 'video games gaming playstation xbox nintendo switch console controller headset gamer steam pc ps5 ps4 series'), 80),

  -- Family & Personal Care
  ('Baby', 'https://amzn.to/49x8irV', 'happy', to_tsvector('english', 'baby infant toddler newborn child diapers formula wipes nursery stroller crib carseat bottles pacifier toys clothes onesies huggies pampers gerber enfamil similac'), 90),
  ('Toys & Games', 'https://amzn.to/4jEwttg', 'dice', to_tsvector('english', 'toys games kids children play educational puzzles dolls action figures lego nerf barbie hot wheels board games playstation xbox nintendo'), 85),
  ('Pets', 'https://amzn.to/4qjwOnu', 'paw', to_tsvector('english', 'pet pets dog cat puppy kitten animal food treats supplies veterinary vet collar leash toys bed crate carrier litter box purina iams pedigree meow mix fancy feast blue buffalo chewy'), 90),
  ('Beauty', 'https://amzn.to/3NjpqtR', 'sparkles', to_tsvector('english', 'beauty makeup cosmetics skincare haircare nails fragrance perfume lotion shampoo conditioner face cream moisturizer serum mascara lipstick foundation salon spa'), 80),
  ('Men''s Grooming', 'https://amzn.to/4jCR5So', 'man', to_tsvector('english', 'mens grooming shaving razor beard trimmer cologne aftershave deodorant body wash hair gel pomade clippers gillette braun philips old spice'), 75),

  -- Food & Grocery
  ('Grocery', 'https://amzn.to/3LreA4u', 'cart', to_tsvector('english', 'grocery groceries food snacks drinks pantry household essentials supermarket walmart target costco kroger safeway publix aldi trader joes whole foods meal dinner lunch breakfast coffee tea'), 90),
  ('Whole Foods Market', 'https://amzn.to/4qjCtu1', 'nutrition', to_tsvector('english', 'whole foods organic natural healthy groceries food market fresh produce vegetables fruits meat seafood dairy gluten free vegan vegetarian'), 85),

  -- Entertainment & Media
  ('Books', 'https://amzn.to/49la6pf', 'book', to_tsvector('english', 'books reading novels fiction nonfiction literature kindle ebook paperback hardcover textbook magazine newspaper library barnes noble'), 85),
  ('Audible Best Sellers', 'https://amzn.to/4jD9j6x', 'headset', to_tsvector('english', 'audible audiobook audiobooks listening books podcast education learning language courses'), 80),
  ('Audible Deals', 'https://amzn.to/457FkO7', 'pricetag', to_tsvector('english', 'audible deals audiobook sale discount cheap bargain'), 75),
  ('Amazon Music', 'https://amzn.to/3Nfny5q', 'musical-notes', to_tsvector('english', 'music streaming songs albums artists playlist spotify apple pandora radio concert tickets instruments guitar piano drums'), 75),

  -- Fashion & Lifestyle
  ('Amazon Fashion', 'https://amzn.to/3LJTM8n', 'shirt', to_tsvector('english', 'fashion clothing clothes apparel shoes accessories style dress shirt pants jeans shorts jacket coat boots sneakers sandals handbag purse wallet watch jewelry nike adidas'), 85),
  ('Sports & Outdoors', 'https://amzn.to/4px8YU7', 'fitness', to_tsvector('english', 'sports outdoors fitness exercise workout gym camping hiking running cycling swimming yoga weights dumbbells treadmill bike bicycle kayak tent sleeping bag backpack nike adidas under armour'), 85),

  -- Automotive & Industrial
  ('Automotive', 'https://amzn.to/3LJGWqC', 'car', to_tsvector('english', 'car auto automotive vehicle maintenance repair parts accessories gas fuel oil tires brakes battery wiper fluid carwash detailing insurance registration dmv mechanic autozone advance oreilly'), 80),
  ('Industrial & Scientific', 'https://amzn.to/3YyU2dl', 'construct', to_tsvector('english', 'industrial scientific lab equipment supplies business commercial office warehouse safety janitorial'), 70),

  -- Specialty
  ('Handmade', 'https://amzn.to/3YFQiGS', 'heart', to_tsvector('english', 'handmade artisan craft handcrafted unique custom made etsy personalized'), 70),

  -- Health & Wellness
  ('Health & Wellness', 'https://amzn.to/4qVvwiK', 'medkit', to_tsvector('english', 'health wellness vitamins supplements pharmacy medicine medication prescription otc over counter first aid bandage thermometer blood pressure doctor hospital clinic medical dental dentist vision eye glasses contacts'), 85),

  -- Office & School
  ('Office Products', 'https://amzn.to/4sE3IRm', 'briefcase', to_tsvector('english', 'office supplies desk work paper pens pencils markers notebooks folders binders stapler tape scissors calculator printer ink toner staples'), 80),
  ('School Supplies', 'https://amzn.to/4qSr1Fv', 'school', to_tsvector('english', 'school supplies backpack lunchbox notebooks binders folders pens pencils crayons markers glue scissors ruler calculator textbooks'), 80);

-- Verify insertion
SELECT name, priority, affiliate_link FROM amazon_categories ORDER BY priority DESC, name;
