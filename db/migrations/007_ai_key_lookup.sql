-- (intentionally empty) An earlier draft added a SECURITY DEFINER lookup for
-- workspace AI keys. Keys are now read only by the server on its own owner
-- connection, so no definer function is needed.
drop function if exists app_workspace_ai_key();
