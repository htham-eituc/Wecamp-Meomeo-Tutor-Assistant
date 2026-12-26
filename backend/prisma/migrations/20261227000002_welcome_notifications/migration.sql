-- A durable key ensures one welcome per application account, even after deletion.
CREATE FUNCTION public.create_welcome_notification(account_id uuid, account_role text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  event_id uuid;
  destination text;
BEGIN
  destination := CASE WHEN account_role = 'TUTOR' THEN '/tutor/dashboard' ELSE '/student/classes' END;
  INSERT INTO public.notification_outbox (id, event_type, dedupe_key, payload, status, processed_at)
  VALUES (gen_random_uuid(), 'ACCOUNT_WELCOME', 'welcome:v1:' || account_id::text,
    jsonb_build_object('recipientIds', jsonb_build_array(account_id::text), 'resourcePath', destination),
    'PROCESSED', now())
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO event_id;

  IF event_id IS NOT NULL THEN
    INSERT INTO public.notifications (id, outbox_id, recipient_user_id, title, body, resource_path)
    VALUES (gen_random_uuid(), event_id, account_id, 'Welcome to MeoDesk!',
      CASE WHEN account_role = 'TUTOR'
        THEN 'Your teaching workspace is ready. Start by creating a class and adding your students.'
        ELSE 'Your learning space is ready. Explore your classes, schedule, and tuition updates.' END,
      destination);
  END IF;
END;
$$;

CREATE FUNCTION public.on_account_welcome()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.create_welcome_notification(NEW.id, NEW.role::text);
  RETURN NEW;
END;
$$;

CREATE TRIGGER app_user_welcome
AFTER INSERT ON public.app_users
FOR EACH ROW EXECUTE FUNCTION public.on_account_welcome();

-- Existing verified/onboarded accounts receive the same one-time welcome.
SELECT public.create_welcome_notification(id, role::text) FROM public.app_users;
