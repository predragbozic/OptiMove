-- Test fixture only. The runtime routes and v123's migration remain unchanged.
do $fixture$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$' then
    raise exception 'Scoped Messages HTTP proof requires a disposable database';
  end if;
end
$fixture$;
