<template>
  <main class="select-data-source">
    <b-form-group v-if="catalogues.length > 0" class="stac-index">
      <b-list-group>
        <template v-for="catalog in catalogues" :key="catalog.id">
          <b-list-group-item button v-if="show(catalog)" :active="url === catalog.url" @click="open(catalog.url)">
            <div class="d-flex justify-content-between align-items-baseline mb-1">
              <strong>{{ catalog.title }}</strong>
              <b-badge v-if="catalog.isApi" variant="danger">{{ $t('index.api') }}</b-badge>
              <b-badge v-else variant="success">{{ $t('index.catalog') }}</b-badge>
            </div>
            <Description :description="catalog.summary" compact />
          </b-list-group-item>
        </template>
      </b-list-group>
    </b-form-group>
  </main>
</template>

<script>
import { mapGetters } from "vuex";
import { defineComponent } from 'vue';
import Description from '../components/Description.vue';
import Utils from '../utils';

export default defineComponent({
  name: "PreconfiguredDataSource",
  components: {
    Description
  },
  props: {
    catalogues: {
      type: Array,
      required: true
    }
  },
  data() {
    return {
      url: '',
    };
  },
  computed: {
    ...mapGetters(['toBrowserPath'])
  },
  created() {
    // Reset loaded STAC catalog
    this.$store.commit('resetCatalog', true);
  },
  methods: {
    show(catalog) {
      if (catalog.access === 'private') {
        return false;
      }
      else if(!this.url) {
        return true;
      }

      return Utils.search(this.url, [catalog.title, catalog.url]);
    },
    open(url) {
      this.url = url;
      this.go();
    },
    go() {
      this.$router.push(this.toBrowserPath(this.url));
    }
  }
});
</script>

<style lang="scss">
@import '../theme/variables.scss';

#stac-browser .select-data-source {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: hidden;

  hr {
    width: 100%;
  }

  .stac-index {
    margin: 0;
    display: flex;
    flex-direction: column;
    flex: 1;
    overflow: hidden;

    > div {
      display: flex;
      flex-direction: column;
      flex: 1;
      overflow: auto;
      border: 1px solid rgba(0,0,0,.125);
      border-radius: $border-radius;

      .list-group {
        width: 100%;

        .list-group-item {
          border: 0;
          border-bottom: 1px solid rgba(0,0,0,.125);
        }

        .active .styled-description a {
          color: white;
        }
      }
    }
  }
}
</style>
