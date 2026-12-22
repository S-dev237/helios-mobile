-- Development only: public passwords, and the tracker that fake-tracker.ts plays.
alter role helios_app password 'helios';
alter role helios_grafana password 'helios';
insert into trackers (id, dev_eui, name, site_name, latitude, longitude, utc_offset_min)
values ('helios-1', '70b3d57ed0000001', 'Helios', 'ENSPY, Yaoundé', 3.8625, 11.5003, 60);
